'use client'

import { useMemo, useState, useTransition } from 'react'
import { Check, Loader2, Mail, Phone, RotateCcw, Search, Send, X } from 'lucide-react'
import type { RadarView } from '../../../lib/leads/radar-view'
import { saveRadarAction, sendNextFichaAction, setRadarLeadStatusAction } from '../../../app/a/[ws]/clientes-prospecao/radar-actions'
import { Toast } from '../ui'
import { Pill, Segmented } from './shared'

const STATUS: Record<string, { label: string; tone: 'neutral' | 'red' | 'green' | 'amber' }> = {
  novo: { label: 'Na base', tone: 'neutral' },
  na_fila: { label: 'Ficha enviada · aguardando contato', tone: 'amber' },
  contatado: { label: 'Atendido', tone: 'green' },
  respondeu: { label: 'Respondeu', tone: 'green' },
  invalido: { label: 'Descartado', tone: 'neutral' },
  opt_out: { label: 'Não quer contato', tone: 'red' },
}
const CANAL: Record<string, string> = { ligar: 'Ligação', whatsapp: 'WhatsApp', atendido: 'Marcou no e-mail', painel: 'Marcado no painel' }
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
type Filter = 'all' | 'na_fila' | 'novo' | 'atendido' | 'invalido'

const fmtPhone = (d: string) => {
  const n = d.startsWith('55') ? d.slice(2) : d
  return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}` : d
}
const fmtWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—')

export function LeadRadarPanel({ ws, view }: { ws: string; view: RadarView }) {
  const [cfg, setCfg] = useState(view.settings)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  function flash(m: string) {
    setToast(m)
    window.setTimeout(() => setToast(null), 4000)
  }
  function run(key: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, okMsg?: string) {
    setBusy(key)
    startTransition(async () => {
      const r = await fn()
      setBusy(null)
      flash(r.ok ? (r.message ?? okMsg ?? 'Pronto.') : (r.error ?? 'Falhou.'))
    })
  }
  function save(next = cfg) {
    setCfg(next)
    run('save', () => saveRadarAction(ws, next), next.enabled ? 'Radar ligado.' : 'Configuração salva.')
  }

  const leads = useMemo(() => {
    const q = query.trim().toLowerCase()
    return view.leads.filter(
      (l) =>
        (filter === 'all' ||
          (filter === 'atendido' ? l.status === 'contatado' || l.status === 'respondeu' : filter === 'invalido' ? l.status === 'invalido' || l.status === 'opt_out' : l.status === filter)) &&
        (!q || `${l.name} ${l.city ?? ''} ${l.phone} ${l.contatoPor ?? ''}`.toLowerCase().includes(q)),
    )
  }, [view.leads, filter, query])

  const missing = [
    !view.ready.mail && 'envio de e-mail (LEADS_MAIL_URL/LEADS_MAIL_TOKEN)',
    !view.ready.google && 'chave do Google (GOOGLE_PLACES_API_KEY) para buscar clínicas novas',
  ].filter(Boolean)

  return (
    <section className="mb-8 rounded-[6px] border border-[#222225] bg-[#111113] p-4 sm:p-5" aria-label="Radar de leads odontológicos">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="uc-title text-[20px] text-[#F7F5F1]">Radar · clínicas odontológicas (DF e entorno)</h2>
          <p className="mt-0.5 max-w-[720px] text-[12px] text-[#8E8A86]">
            Cada clínica vai para uma pessoa da equipe, em rodízio e sem repetir. Quem entra em contato recebe a próxima na hora. O radar nunca fala com a clínica.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy !== null || !view.available}
            onClick={() => run('next', () => sendNextFichaAction(ws))}
            className="inline-flex h-9 items-center gap-1.5 rounded-[5px] border border-[#2A2A2E] px-3 text-[12px] font-semibold text-[#ECE9E3] hover:border-[#D7141F] disabled:opacity-40"
          >
            {busy === 'next' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Enviar próxima ficha agora
          </button>
          <button
            type="button"
            disabled={busy !== null || !view.available}
            onClick={() => save({ ...cfg, enabled: !cfg.enabled })}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[5px] px-4 text-[12px] font-bold disabled:opacity-40 ${cfg.enabled ? 'border border-[#2A2A2E] text-[#ECE9E3] hover:border-[#D7141F]' : 'bg-[#D7141F] text-white hover:bg-[#B5121B]'}`}
          >
            {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : null}
            {cfg.enabled ? 'Pausar radar' : 'Ativar radar'}
          </button>
        </div>
      </div>

      {!view.available && (
        <div className="mt-3 rounded-[5px] border border-[#D7141F]/40 bg-[#D7141F]/10 p-3 text-[12px] text-[#FFB199]">
          O banco ainda não tem as colunas do radar (migration 20261130120000_lead_radar.sql pendente).
        </div>
      )}
      {missing.length > 0 && (
        <div className="mt-3 rounded-[5px] border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-[12px] text-[#FCD34D]">Falta configurar: {missing.join(' · ')}.</div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Na base (a enviar)', view.counts.base],
          [`Fichas hoje (de ${cfg.dailyLimit})`, view.counts.fichasHoje],
          ['Aguardando seu contato', view.counts.aguardando],
          ['Atendidos', view.counts.atendidos],
        ].map(([label, n]) => (
          <div key={label as string} className="rounded-[5px] border border-[#222225] bg-[#0B0B0C] px-3 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">{label}</div>
            <div className="mt-1 font-mono text-[22px] font-bold text-[#F7F5F1]">{n}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3 text-[12px] text-[#CFCBC4]">
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">Das</span>
          <input type="time" value={cfg.start} onChange={(e) => setCfg({ ...cfg, start: e.target.value })} className="h-9 rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-2 text-[#ECE9E3]" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">Até</span>
          <input type="time" value={cfg.end} onChange={(e) => setCfg({ ...cfg, end: e.target.value })} className="h-9 rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-2 text-[#ECE9E3]" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">Fichas por dia</span>
          <input
            type="number"
            min={1}
            max={50}
            value={cfg.dailyLimit}
            onChange={(e) => setCfg({ ...cfg, dailyLimit: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })}
            className="h-9 w-24 rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-2 text-[#ECE9E3]"
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">Dias</span>
          <div className="flex gap-1">
            {DAYS.map((d, i) => {
              const on = cfg.days.includes(i)
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setCfg({ ...cfg, days: on ? cfg.days.filter((x) => x !== i) : [...cfg.days, i].sort() })}
                  className={`h-9 w-10 rounded-[5px] border text-[11px] font-semibold ${on ? 'border-[#D7141F] bg-[#D7141F]/15 text-white' : 'border-[#2A2A2E] text-[#8E8A86]'}`}
                >
                  {d}
                </button>
              )
            })}
          </div>
        </div>
        <button
          type="button"
          disabled={busy !== null || !view.available}
          onClick={() => save()}
          className="h-9 rounded-[5px] border border-[#2A2A2E] px-3 font-semibold text-[#ECE9E3] hover:border-[#D7141F] disabled:opacity-40"
        >
          Salvar horário
        </button>
        <span className="font-mono text-[11px] text-[#85817C]">Status: {cfg.enabled ? 'ligado' : 'pausado'}</span>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Segmented
          ariaLabel="Situação do lead"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Todos' },
            { value: 'na_fila', label: 'Aguardando' },
            { value: 'novo', label: 'Na base' },
            { value: 'atendido', label: 'Atendidos' },
            { value: 'invalido', label: 'Descartados' },
          ]}
        />
        <label className="relative min-w-[200px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#85817C]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar clínica, região, telefone ou e-mail..."
            aria-label="Buscar leads"
            className="h-[36px] w-full rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] pl-9 pr-3 text-[13px] text-[#ECE9E3] outline-none placeholder:text-[#85817C] focus:border-[#D7141F]"
          />
        </label>
        <span className="font-mono text-[11px] text-[#85817C]">
          {leads.length} de {view.counts.total}
        </span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-[6px] border border-[#222225]">
        <table className="w-full min-w-[1080px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#1C1C1F] bg-[#0E0E10] font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#8E8A86]">
              <th className="px-3 py-2.5">Clínica</th>
              <th className="px-3 py-2.5">Região</th>
              <th className="px-3 py-2.5">Telefone</th>
              <th className="px-3 py-2.5">Fonte</th>
              <th className="px-3 py-2.5">Ficha enviada</th>
              <th className="px-3 py-2.5">Situação</th>
              <th className="px-3 py-2.5">Quem entrou em contato</th>
              <th className="px-3 py-2.5 text-right">Ações</th>
            </tr>
          </thead>
          <tbody>
            {leads.slice(0, 500).map((l) => {
              const st = STATUS[l.status] ?? { label: l.status, tone: 'neutral' as const }
              const attended = l.status === 'contatado' || l.status === 'respondeu'
              return (
                <tr key={l.id} className="border-b border-[#18181B] bg-[#111113] text-[12px] last:border-b-0 hover:bg-[#131315]">
                  <td className="max-w-[260px] px-3 py-2.5">
                    <span className="block truncate text-[13px] font-semibold text-[#ECE9E3]">{l.name}</span>
                    {l.website && <span className="block truncate text-[11px] text-[#85817C]">{l.website}</span>}
                  </td>
                  <td className="px-3 py-2.5 text-[#CFCBC4]">{[l.city, l.uf].filter(Boolean).join('/') || '—'}</td>
                  <td className="px-3 py-2.5 font-mono text-[#CFCBC4]">
                    <a href={`tel:+${l.phone}`} className="inline-flex items-center gap-1 hover:text-[#F0333D]">
                      <Phone size={11} /> {fmtPhone(l.phone)}
                    </a>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-[#8E8A86]">{l.sources.join(' + ') || '—'}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-[#CFCBC4]">
                    {l.fichaAt ? (
                      <span className="inline-flex items-center gap-1">
                        <Mail size={11} /> {fmtWhen(l.fichaAt)}
                      </span>
                    ) : (
                      '—'
                    )}
                    {l.enviadaPara.length > 0 && (
                      <span className="block max-w-[200px] truncate text-[10px] text-[#85817C]" title={l.enviadaPara.join(', ')}>
                        {l.enviadaPara.length === 1 ? l.enviadaPara[0] : `${l.enviadaPara.length} pessoas`}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <Pill tone={st.tone}>{st.label}</Pill>
                    {l.atendidoAt && <span className="ml-2 font-mono text-[10px] text-[#85817C]">{fmtWhen(l.atendidoAt)}</span>}
                  </td>
                  <td className="max-w-[220px] px-3 py-2.5">
                    {l.contatoPor ? (
                      <>
                        <span className="block truncate text-[#ECE9E3]" title={l.contatoPor}>{l.contatoPor}</span>
                        {l.contatoCanal && <span className="block text-[11px] text-[#85817C]">{CANAL[l.contatoCanal] ?? l.contatoCanal}</span>}
                      </>
                    ) : (
                      <span className="text-[#85817C]">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    {!attended && (
                      <button
                        type="button"
                        title="Marcar como atendido"
                        disabled={busy !== null}
                        onClick={() => run(l.id, () => setRadarLeadStatusAction(ws, l.id, 'contatado'), 'Marcado como atendido.')}
                        className="inline-flex h-8 items-center gap-1 rounded-[5px] px-2 text-[11px] font-semibold text-[#4ADE80] hover:bg-white/[0.05] disabled:opacity-40"
                      >
                        {busy === l.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Atendido
                      </button>
                    )}
                    {(attended || l.status === 'invalido' || l.status === 'na_fila') && (
                      <button
                        type="button"
                        title="Voltar para a base (recebe nova ficha depois)"
                        aria-label={`Voltar ${l.name} para a base`}
                        disabled={busy !== null}
                        onClick={() => run(l.id, () => setRadarLeadStatusAction(ws, l.id, 'novo'), 'Voltou para a base.')}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#8E8A86] hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                    {l.status !== 'invalido' && l.status !== 'opt_out' && (
                      <button
                        type="button"
                        title="Descartar (não enviar ficha)"
                        aria-label={`Descartar ${l.name}`}
                        disabled={busy !== null}
                        onClick={() => run(l.id, () => setRadarLeadStatusAction(ws, l.id, 'invalido'), 'Descartado.')}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#8E8A86] hover:bg-white/[0.05] hover:text-[#F0333D] disabled:opacity-40"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
            {leads.length === 0 && (
              <tr>
                <td colSpan={8} className="bg-[#111113] px-3 py-10 text-center text-[13px] text-[#85817C]">
                  {view.counts.total === 0 ? 'Nenhuma clínica na base ainda — o radar busca no Google (com a chave) ou importe a base da Receita.' : 'Nenhum lead com esses filtros.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Toast message={toast} />
    </section>
  )
}
