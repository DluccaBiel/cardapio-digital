'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, MessageCircle, Search } from 'lucide-react'
import type { AdLead, AdLeadsView } from '../../../lib/leads/ad-leads-view'
import type { MetaCrmStatus } from '../../../lib/leads/meta-crm-run'
import { setAdLeadStatusAction } from '../../../app/a/[ws]/clientes-prospecao/ad-leads-actions'
import { Toast } from '../ui'
import { FilterSelect, Pill } from './shared'
import { pl } from '@/lib/format'

const STATUS: Record<AdLead['status'], { label: string; tone: 'neutral' | 'red' | 'green' | 'amber' }> = {
  novo: { label: 'Novo · chamar já', tone: 'red' },
  em_contato: { label: 'Em contato', tone: 'amber' },
  reuniao: { label: 'Reunião marcada', tone: 'green' },
  cliente: { label: 'Virou cliente', tone: 'green' },
  descartado: { label: 'Descartado', tone: 'neutral' },
}
type Filter = 'all' | AdLead['status']
type Level = 'all' | AdLead['level']
const LEVEL: Record<AdLead['level'], { label: string; tone: 'red' | 'amber' | 'neutral' }> = {
  A: { label: 'Lead A · pronto para começar', tone: 'red' },
  B: { label: 'Lead B · precisa de ajuste', tone: 'amber' },
  C: { label: 'Lead C · ainda não é a hora', tone: 'neutral' },
}

const fmtPhone = (n: string) => (n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`)
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  return `${Math.floor(s / 86400)} d`
}

export function AdLeadsPanel({ ws, view, metaCrm }: { ws: string; view: AdLeadsView; metaCrm?: MetaCrmStatus | null }) {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('all')
  const [level, setLevel] = useState<Level>('all')
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [, startTransition] = useTransition()

  // Lead novo aparece sozinho: relê a cada 20 s e atualiza o relógio "há X".
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    const r = window.setInterval(() => !document.hidden && router.refresh(), 20_000)
    return () => {
      window.clearInterval(t)
      window.clearInterval(r)
    }
  }, [router])

  const leads = useMemo(() => {
    const q = query.trim().toLowerCase()
    return view.leads.filter((l) => (filter === 'all' || l.status === filter) && (level === 'all' || l.level === level) && (!q || `${l.name} ${l.clinic ?? ''} ${l.city ?? ''} ${l.phone}`.toLowerCase().includes(q)))
  }, [view.leads, filter, level, query])

  const today = new Date(now).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  const counts = {
    hoje: view.leads.filter((l) => new Date(l.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) === today).length,
    novos: view.leads.filter((l) => l.status === 'novo').length,
    a: view.leads.filter((l) => l.level === 'A').length,
    b: view.leads.filter((l) => l.level === 'B').length,
    c: view.leads.filter((l) => l.level === 'C').length,
    reunioes: view.leads.filter((l) => l.status === 'reuniao' || l.status === 'cliente').length,
  }

  function setStatus(l: AdLead, status: string) {
    setBusy(l.id)
    startTransition(async () => {
      const r = await setAdLeadStatusAction(ws, l.id, status)
      setBusy(null)
      if (!r.ok) {
        setToast(r.error)
        window.setTimeout(() => setToast(null), 4000)
      }
    })
  }

  const missing = [!view.ready.workspace && 'LP_LEADS_WORKSPACE', !view.ready.group && 'LP_LEADS_GROUP'].filter(Boolean)

  return (
    <section aria-label="Leads dos anúncios">
      {!view.available && (
        <div className="mb-4 rounded-[5px] border border-[#D7141F]/40 bg-[#D7141F]/10 p-3 text-[12px] text-[#FFB199]">
          O banco ainda não tem a tabela dos leads dos anúncios (migration 20261207150000_ad_leads.sql pendente).
        </div>
      )}
      {missing.length > 0 && (
        <div className="mb-4 rounded-[5px] border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-[12px] text-[#FCD34D]">Falta configurar na Vercel: {missing.join(' · ')}.</div>
      )}

      {metaCrm && <MetaCrmBanner s={metaCrm} />}

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Chegaram hoje', counts.hoje],
          ['Novos · chamar já', counts.novos],
          ['Lead A · B · C', `${counts.a} · ${counts.b} · ${counts.c}`],
          ['Reunião ou cliente', counts.reunioes],
        ].map(([label, n]) => (
          <div key={label as string} className="rounded-[5px] border border-[#222225] bg-[#111113] px-3 py-2.5">
            <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">{label}</div>
            <div className="mt-1 font-mono text-[22px] font-bold text-[#F7F5F1]">{n}</div>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[6px] border border-[#222225] bg-[#111113] p-3">
        <label className="relative min-w-[220px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#85817C]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome, clínica, cidade ou telefone..."
            aria-label="Buscar leads dos anúncios"
            className="h-[36px] w-full rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] pl-9 pr-3 text-[13px] text-[#ECE9E3] outline-none placeholder:text-[#85817C] focus:border-[#D7141F]"
          />
        </label>
        <FilterSelect
          ariaLabel="Status"
          value={filter}
          onChange={setFilter}
          options={[{ value: 'all', label: 'Todos os status' }, ...Object.entries(STATUS).map(([value, s]) => ({ value: value as Filter, label: s.label }))]}
        />
        <FilterSelect
          ariaLabel="Classe do lead"
          value={level}
          onChange={setLevel}
          options={[{ value: 'all', label: 'Lead A, B e C' }, ...Object.entries(LEVEL).map(([value, s]) => ({ value: value as Level, label: s.label }))]}
        />
        <span className="ml-auto font-mono text-[11px] text-[#85817C]">
          {leads.length} de {view.leads.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-[6px] border border-[#222225]">
        <table className="w-full min-w-[1080px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#222225] bg-[#111113] font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">
              <th className="px-3 py-2.5">Chegou</th>
              <th className="px-3 py-2.5">Lead</th>
              <th className="px-3 py-2.5">Respostas</th>
              <th className="px-3 py-2.5">Origem</th>
              <th className="px-3 py-2.5">Grupo</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Ação</th>
            </tr>
          </thead>
          <tbody>
            {leads.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-[13px] text-[#8E8A86]">
                  {view.leads.length ? 'Nenhum lead com esse filtro.' : 'Ainda não chegou ninguém pela LP. Quando chegar, aparece aqui e no grupo da equipe.'}
                </td>
              </tr>
            )}
            {leads.map((l) => (
              <tr key={l.id} className="border-b border-[#1A1A1D] align-top text-[13px] text-[#ECE9E3] last:border-0">
                <td className="px-3 py-3 font-mono text-[12px]">
                  <div>{fmtWhen(l.createdAt)}</div>
                  <div className={l.status === 'novo' ? 'text-[#F0333D]' : 'text-[#85817C]'}>há {ago(l.createdAt, now)}</div>
                </td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2 font-semibold">
                    {l.name} <Pill tone={LEVEL[l.level]?.tone ?? 'neutral'}>{`Lead ${l.level}${l.score != null ? ` · ${l.score}/9` : ''}`}</Pill>
                  </div>
                  <div className="text-[12px] text-[#8E8A86]">{[l.clinic, l.city].filter(Boolean).join(' · ') || '—'}</div>
                  <div className="font-mono text-[12px] text-[#CFCBC4]">{fmtPhone(l.phone)}</div>
                </td>
                <td className="px-3 py-3 text-[12px] text-[#CFCBC4]">
                  <div>{l.procedure ?? '—'}</div>
                  <div className="text-[#8E8A86]">Fatura {l.revenue ?? '—'} · Verba {l.budget ?? '—'}</div>
                  <div className="text-[#8E8A86]">Começar: {l.timeline ?? '—'}</div>
                </td>
                <td className="px-3 py-3 text-[12px] text-[#CFCBC4]">
                  <div>{l.source ?? 'direto'}</div>
                  <div className="text-[#8E8A86]">{[l.campaign, l.page].filter(Boolean).join(' · ') || '—'}</div>
                </td>
                <td className="px-3 py-3 text-[12px]">
                  {l.notifiedAt ? <Pill tone="green">enviado</Pill> : <span title={l.notifyError ?? ''}><Pill tone="red">não enviado</Pill></span>}
                  {!l.notifiedAt && l.notifyError && <div className="mt-1 max-w-[200px] text-[11px] text-[#8E8A86]">{l.notifyError}</div>}
                </td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`Status de ${l.name}`}
                      value={l.status}
                      disabled={busy === l.id}
                      onChange={(e) => setStatus(l, e.target.value)}
                      className="h-[32px] cursor-pointer rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-2 text-[12px] text-[#ECE9E3] outline-none focus:border-[#D7141F]"
                    >
                      {Object.entries(STATUS).map(([v, s]) => (
                        <option key={v} value={v}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    {busy === l.id && <Loader2 size={14} className="animate-spin text-[#8E8A86]" />}
                  </div>
                </td>
                <td className="px-3 py-3 text-right">
                  <a
                    href={`https://wa.me/55${l.phone}?text=${encodeURIComponent(`Oi, ${l.name.split(' ')[0]}! Aqui é da UNDERCUT. Recebemos seu diagnóstico${l.clinic ? ` da ${l.clinic}` : ''}.`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => l.status === 'novo' && setStatus(l, 'em_contato')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-[#D7141F] px-3 text-[12px] font-bold text-white hover:bg-[#B5121B]"
                  >
                    <MessageCircle size={14} /> WhatsApp
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Toast message={toast} />
    </section>
  )
}

/** CRM → Meta (API de Conversões): ligado/desligado, eventos dos últimos 7 dias e o último erro. */
function MetaCrmBanner({ s }: { s: MetaCrmStatus }) {
  if (!s.on)
    return (
      <div className="mb-4 rounded-[5px] border border-[#222225] bg-[#111113] p-3 text-[12px] text-[#CFCBC4]">
        <span className="font-semibold text-[#ECE9E3]">Meta ← CRM desligado.</span> Para a Meta aprender quais leads viram reunião e cliente, cadastre na
        Vercel <code className="font-mono">META_CAPI_DATASET_ID</code> e <code className="font-mono">META_CAPI_TOKEN</code> (Gerenciador de Eventos → conjunto de
        dados → Configurações → API de Conversões → Gerar token).
      </div>
    )
  const bad = s.failed7d > 0
  return (
    <div
      className={`mb-4 rounded-[5px] border p-3 text-[12px] ${bad ? 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]' : 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]'}`}
    >
      <span className="font-semibold">Meta ← CRM ligado{s.test ? ' (modo teste: só aparece em "Testar eventos")' : ''}.</span> Cada etapa (Lead, Lead qualificado, Em contato,
      Reunião marcada, Cliente) vai para a Meta. Últimos 7 dias: {s.sent7d} {pl(s.sent7d, 'evento')} enviados{bad ? `, ${s.failed7d} com falha — ${s.lastError}` : ''}.
    </div>
  )
}
