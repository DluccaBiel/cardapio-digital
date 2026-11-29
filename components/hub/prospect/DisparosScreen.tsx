'use client'

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  CalendarClock,
  Loader2,
  Pause,
  Play,
  QrCode,
  Radio,
  Plus,
  Users,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import type { Campaign, ProspectLead, WhatsappSession } from '../../../lib/db/disparos'
import {
  addManualLeadsAction,
  createCampaignAction,
  setCampaignStatusAction,
  triggerCampaignNowAction,
  triggerDisparosAction,
  whatsappConnectAction,
  whatsappStatusAction,
} from '../../../app/a/[ws]/disparos/actions'
import { whatsappTickAction } from '../../../app/a/[ws]/relatorios/actions'
import { FieldLabel, Toast, cn } from '../ui'
import { PageHeader, Pill } from './shared'

type Props = {
  ws: string
  canManage: boolean
  ready: boolean
  initialSession: WhatsappSession | null
  leads: ProspectLead[]
  campaigns: Campaign[]
}

const INPUT =
  'h-[38px] w-full rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 text-[13px] text-[#ECE9E3] outline-none placeholder:text-[#85817C] focus:border-[#D7141F]'
const CARD = 'rounded-[6px] border border-[#222225] bg-[#111113] p-4 md:p-5'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 rounded-[5px] bg-[#D7141F] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#B5121B] disabled:opacity-40'
const BTN_GHOST =
  'inline-flex items-center gap-1.5 rounded-[5px] border border-[#2A2A2E] px-3 py-1.5 text-[12px] font-semibold text-[#CFCBC4] hover:border-[#D7141F] hover:text-white disabled:opacity-40'

const DAYS = [
  { v: 1, l: 'Seg' },
  { v: 2, l: 'Ter' },
  { v: 3, l: 'Qua' },
  { v: 4, l: 'Qui' },
  { v: 5, l: 'Sex' },
  { v: 6, l: 'Sáb' },
  { v: 0, l: 'Dom' },
]

const INTERVALS = [
  { key: 'cauteloso', label: 'Cauteloso · 3 a 6 min', min: 180, max: 360 },
  { key: 'seguro', label: 'Seguro · 1 a 3 min (recomendado)', min: 60, max: 180 },
  { key: 'moderado', label: 'Moderado · 45 a 90 s', min: 45, max: 90 },
  { key: 'custom', label: 'Personalizado', min: 0, max: 0 },
] as const

const LEAD_STATUS: Record<ProspectLead['status'], { label: string; tone: 'neutral' | 'green' | 'amber' | 'red' }> = {
  novo: { label: 'Novo', tone: 'green' },
  na_fila: { label: 'Na fila', tone: 'amber' },
  contatado: { label: 'Contatado', tone: 'neutral' },
  respondeu: { label: 'Respondeu', tone: 'green' },
  opt_out: { label: 'Pediu p/ sair', tone: 'red' },
  invalido: { label: 'Sem WhatsApp', tone: 'red' },
}

const STATUS_TEXT: Record<string, string> = {
  disconnected: 'desconectado',
  starting: 'iniciando conexão',
  qr: 'aguardando a leitura do QR code',
  connecting: 'QR lido — vinculando',
  syncing: 'vinculado, sincronizando',
  ready: 'conectado e pronto para enviar',
  logged_out: 'desvinculado pelo celular — conecte de novo',
  error: 'erro na conexão',
}

const CAMPAIGN_STATUS: Record<Campaign['status'], { label: string; tone: 'neutral' | 'green' | 'amber' | 'red' }> = {
  agendada: { label: 'Agendado', tone: 'amber' },
  enviando: { label: 'Enviando', tone: 'green' },
  pausada: { label: 'Pausado', tone: 'neutral' },
  concluida: { label: 'Concluído', tone: 'green' },
  cancelada: { label: 'Cancelado', tone: 'red' },
}

function todaySP(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function fmtPhone(p: string | null | undefined): string {
  if (!p) return ''
  const d = p.replace(/^55/, '')
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : p
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

export function DisparosScreen({ ws, canManage, ready, initialSession, leads: initialLeads, campaigns }: Props) {
  const [toast, setToast] = useState<string | null>(null)
  const flash = useCallback((t: string) => {
    setToast(t)
    window.setTimeout(() => setToast(null), 4000)
  }, [])

  const router = useRouter()
  const [session, setSession] = useState<WhatsappSession | null>(initialSession)
  /** Servidor do WhatsApp respondendo agora (null = verificando). */
  const [workerOnline, setWorkerOnline] = useState<boolean | null>(null)
  const [apiError, setApiError] = useState<string | null>(null)
  const pendingLink = workerOnline === true && (session?.status === 'qr' || session?.status === 'connecting')
  const onSession = useCallback((s: WhatsappSession | null, online: boolean) => {
    setSession(s)
    setWorkerOnline(online)
  }, [])

  // Status real, consultado no servidor do WhatsApp (QR na tela: a cada 2 s).
  useEffect(() => {
    if (!canManage) return
    let alive = true
    const tick = async () => {
      const r = await whatsappStatusAction(ws).catch(() => null)
      if (!alive || !r || !r.ok) return
      setSession(r.session)
      setWorkerOnline(r.workerOnline)
      setApiError(r.apiError)
    }
    tick()
    const id = window.setInterval(tick, pendingLink ? 2000 : 8000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [ws, canManage, pendingLink])

  // Com a tela aberta, a própria tela empurra a fila de envios (o cron cobre quando ela está fechada).
  useEffect(() => {
    if (!canManage || !ready) return
    let busy = false
    const id = window.setInterval(async () => {
      if (busy) return
      busy = true
      const r = await whatsappTickAction(ws).catch(() => null)
      busy = false
      if (r?.ok && r.sent > 0) router.refresh()
    }, 30_000)
    return () => window.clearInterval(id)
  }, [ws, canManage, ready, router])

  // Público: leads conhecidos + novos desta busca, com seleção
  const [leads, setLeads] = useState<ProspectLead[]>(initialLeads)
  useEffect(() => setLeads(initialLeads), [initialLeads])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [fromSdr, setFromSdr] = useState(false)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (params.get('fromSdr')) setFromSdr(true)
      const idsParam = params.get('ids')
      if (idsParam) {
        const idList = idsParam.split(',').filter(Boolean)
        if (idList.length > 0) {
          setSelected(new Set(idList))
          return
        }
      }
    }
    setSelected((prev) => {
      if (prev.size > 0) return prev
      const novos = initialLeads.filter((l) => l.status === 'novo').map((l) => l.id)
      return new Set(novos)
    })
  }, [initialLeads])

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-10 pt-5 sm:px-6 md:px-[30px] md:pt-[26px]">
      <PageHeader title="Disparos WhatsApp" description="Conecte seu WhatsApp pelo QR code, escolha o público e agende os envios com intervalo seguro." />

      {fromSdr && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-[6px] border border-[#22C55E]/40 bg-[#0F291E]/70 px-4 py-3 text-[13px] text-[#86EFAC]">
          <span>
            ✨ <b>Empresas recebidas do SDR!</b> Elas já estão selecionadas no público abaixo. Escreva sua mensagem usando <code>{'{nome}'}</code> e dispare quando quiser.
          </span>
          <button type="button" onClick={() => setFromSdr(false)} className="text-[#86EFAC]/70 hover:text-white">
            <X size={14} />
          </button>
        </div>
      )}

      {!ready && (
        <div className="mb-4 rounded-[6px] border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-4 py-3 text-[12px] text-[#FBBF24]">
          As tabelas de disparo ainda não existem neste banco — aplique a migration <code>20261118120000_whatsapp_disparos.sql</code>.
        </div>
      )}
      {!canManage && (
        <div className="mb-4 rounded-[6px] border border-[#2A2A2E] bg-[#111113] px-4 py-3 text-[12px] text-[#8E8A86]">
          Somente dono ou coordenador conectam o WhatsApp e criam disparos. Você pode acompanhar os envios abaixo.
        </div>
      )}

      {ready && canManage && <DispatchBar ws={ws} session={session} workerOnline={workerOnline} campaigns={campaigns} flash={flash} />}

      {ready && canManage && <WhatsAppCard ws={ws} session={session} onSession={onSession} workerOnline={workerOnline} apiError={apiError} flash={flash} />}
      {ready && canManage && <PublicoCard ws={ws} leads={leads} setLeads={setLeads} selected={selected} setSelected={setSelected} flash={flash} />}
      {ready && canManage && <CampaignForm ws={ws} selected={selected} leads={leads} onCreated={() => setSelected(new Set())} flash={flash} />}
      {ready && <CampaignList ws={ws} campaigns={campaigns} canManage={canManage} flash={flash} />}

      <Toast message={toast} />
    </div>
  )
}

// ===========================================================================
// Barra de status dos disparos (sem robô: o envio sai pelo servidor do WhatsApp)
// ===========================================================================
function DispatchBar({
  ws,
  session,
  workerOnline,
  campaigns,
  flash,
}: {
  ws: string
  session: WhatsappSession | null
  workerOnline: boolean | null
  campaigns: Campaign[]
  flash: (t: string) => void
}) {
  const router = useRouter()
  const [pending, start] = useTransition()

  const activeCamp = campaigns.find((c) => c.status === 'enviando')
  const nextCamp = campaigns.find((c) => c.status === 'agendada' || c.status === 'pausada')
  const isLinked = workerOnline === true && session?.status === 'ready'

  const handleStart = () => {
    start(async () => {
      const r = await triggerDisparosAction(ws)
      flash(r.ok ? r.message : r.error)
      router.refresh()
    })
  }

  const handlePause = (id: string) => {
    start(async () => {
      const r = await setCampaignStatusAction(ws, id, 'pausada')
      if (!r.ok) return flash(r.error)
      flash('Disparos pausados.')
      router.refresh()
    })
  }

  return (
    <div className="mb-6 overflow-hidden rounded-[8px] border border-[#D7141F]/40 bg-gradient-to-r from-[#1A0A0D] via-[#111113] to-[#0E0E10] p-4 shadow-[0_0_20px_rgba(215,20,31,0.08)]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[6px] border border-[#D7141F]/50 bg-[#250D11] text-[#D7141F]">
            <Radio size={20} className={activeCamp ? 'animate-pulse text-[#22C55E]' : ''} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#CFCBC4]">Disparos</span>
              {workerOnline === null ? (
                <span className="rounded bg-[#2A2A2E] px-2 py-0.5 text-[10px] font-medium text-[#8E8A86]">Verificando WhatsApp…</span>
              ) : isLinked ? (
                <span className="rounded bg-[#15803D]/15 px-2 py-0.5 text-[10px] font-medium text-[#86EFAC]">WhatsApp conectado</span>
              ) : workerOnline === false ? (
                <span className="rounded bg-[#B91C1C]/25 px-2 py-0.5 text-[10px] font-bold text-[#F87171]">Servidor do WhatsApp sem resposta</span>
              ) : session?.status === 'qr' ? (
                <span className="rounded bg-[#78350F]/20 px-2 py-0.5 text-[10px] font-medium text-[#FBBF24]">Aguardando leitura do QR</span>
              ) : (
                <span className="rounded bg-[#2A2A2E] px-2 py-0.5 text-[10px] font-medium text-[#8E8A86]">WhatsApp desconectado</span>
              )}
            </div>
            <p className="mt-0.5 text-[12px] text-[#ECE9E3]">
              {activeCamp ? (
                <span>
                  Disparando agora: <b className="text-white">{activeCamp.name}</b> ({activeCamp.sent_count}/{activeCamp.total} enviados)
                </span>
              ) : nextCamp ? (
                <span>
                  Fila pronta: <b className="text-white">{nextCamp.name}</b> ({nextCamp.total} contatos)
                </span>
              ) : (
                <span className="text-[#8E8A86]">Nenhum disparo na fila. Monte o público e agende uma mensagem abaixo.</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeCamp ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => handlePause(activeCamp.id)}
              className="inline-flex items-center gap-1.5 rounded-[5px] bg-[#F59E0B] px-5 py-2.5 text-[13px] font-bold text-black hover:bg-[#D97706] disabled:opacity-40"
            >
              {pending ? <Loader2 size={15} className="animate-spin" /> : <Pause size={15} />}
              Pausar disparos
            </button>
          ) : (
            <button
              type="button"
              disabled={pending || !nextCamp}
              onClick={handleStart}
              className="inline-flex items-center gap-2 rounded-[5px] bg-[#16A34A] px-5 py-2.5 text-[13px] font-bold text-white shadow-lg shadow-[#16A34A]/25 hover:bg-[#15803D] active:scale-[0.99] disabled:opacity-40"
            >
              {pending ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
              Iniciar disparos
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ===========================================================================
// 1) Conexão WhatsApp — QR real gerado no clique, status consultado agora
// ===========================================================================
export function WhatsAppCard({
  ws,
  session,
  onSession,
  workerOnline,
  apiError,
  flash,
}: {
  ws: string
  session: WhatsappSession | null
  onSession: (session: WhatsappSession | null, online: boolean) => void
  /** Servidor do WhatsApp respondendo agora (null = verificando). */
  workerOnline: boolean | null
  apiError: string | null
  flash: (t: string) => void
}) {
  const [pending, start] = useTransition()

  const checking = workerOnline === null
  const offline = workerOnline === false
  // Sem resposta do servidor, nunca mostramos o "conectado" guardado no banco.
  const st = workerOnline ? (session?.status ?? 'disconnected') : 'disconnected'
  const linked = st === 'ready'

  function request(connect: boolean) {
    start(async () => {
      if (!connect && !window.confirm('Desconectar este WhatsApp do Undercut? Os envios param até conectar de novo.')) return
      const r = await whatsappConnectAction(ws, connect)
      if (!r.ok) return flash(r.error)
      onSession(r.session, r.workerOnline)
      flash(connect ? (r.session?.status === 'ready' ? 'Este WhatsApp já está conectado.' : 'QR code gerado — leia com o celular.') : 'WhatsApp desconectado.')
    })
  }

  return (
    <section className={cn(CARD, 'mb-6')}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="uc-title flex items-center gap-2 text-[18px] text-[#F7F5F1]">
          <Smartphone size={18} className="text-[#D7141F]" /> Conexão do WhatsApp
        </h2>
        <div className="flex items-center gap-2">
          {checking ? (
            <Pill>Verificando</Pill>
          ) : offline ? (
            <Pill tone="red">Sem resposta</Pill>
          ) : linked ? (
            <Pill tone="green">Conectado</Pill>
          ) : st === 'qr' ? (
            <Pill tone="amber">Aguardando QR</Pill>
          ) : st === 'connecting' ? (
            <Pill tone="amber">Conectando</Pill>
          ) : (
            <Pill>Desconectado</Pill>
          )}
        </div>
      </div>

      <p className="mb-3 font-mono text-[11px] text-[#8E8A86]">
        Status real: <b className="text-[#ECE9E3]">{checking ? 'verificando…' : offline ? 'servidor do WhatsApp sem resposta' : STATUS_TEXT[st] ?? st}</b>
        {!checking && !offline && session?.worker_seen_at ? ` · verificado ${fmtDateTime(session.worker_seen_at)}` : ''}
      </p>

      {offline && (
        <div className="mb-4 rounded-[5px] border border-[#D7141F]/40 bg-[#1F0D0F]/60 p-3 text-[12px] leading-relaxed text-[#FFB199]">
          {apiError || 'O servidor do WhatsApp não respondeu.'} Sem ele não há QR, status nem envio — fale com quem administra o Undercut.
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-[320px_1fr]">
        <div className="flex min-h-[220px] items-center justify-center rounded-[6px] border border-dashed border-[#2A2A2E] bg-[#0B0B0C] p-3">
          {st === 'qr' && session?.qr_data_url ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={session.qr_data_url} alt="QR code para vincular o WhatsApp" width={280} height={280} className="rounded bg-white p-2" />
          ) : linked ? (
            <div className="text-center">
              <ShieldCheck size={44} className="mx-auto text-[#4ADE80]" />
              <p className="mt-2 text-[14px] font-semibold text-[#ECE9E3]">{session?.display_name || 'WhatsApp conectado'}</p>
              <p className="font-mono text-[12px] text-[#8E8A86]">{fmtPhone(session?.phone)}</p>
            </div>
          ) : pending || st === 'connecting' ? (
            <div className="text-center text-[12px] text-[#8E8A86]">
              <Loader2 size={28} className="mx-auto mb-2 animate-spin text-[#D7141F]" />
              {st === 'connecting' ? 'Conectando…' : 'Gerando QR code…'}
            </div>
          ) : (
            <div className="text-center text-[12px] text-[#85817C]">
              <QrCode size={44} className="mx-auto mb-2 text-[#3A3A3F]" />
              Clique em “Gerar QR code”
            </div>
          )}
        </div>

        <div className="flex flex-col justify-between gap-4">
          {st === 'qr' ? (
            <ol className="list-decimal space-y-1.5 pl-5 text-[13px] text-[#CFCBC4]">
              <li>Abra o WhatsApp no celular do número que vai enviar.</li>
              <li>
                Toque em <b>⋮ / Configurações → Aparelhos conectados → Conectar aparelho</b>.
              </li>
              <li>Aponte a câmera para o QR code ao lado. Se expirar, gere um novo.</li>
            </ol>
          ) : linked ? (
            <div className="text-[13px] text-[#ECE9E3]">
              <p>Conectado e pronto para enviar.</p>
              <p className="mt-1 font-mono text-[11px] text-[#85817C]">Conectado desde {fmtDateTime(session?.connected_at ?? null)}</p>
            </div>
          ) : (
            <p className="text-[13px] leading-relaxed text-[#8E8A86]">
              Conexão <b className="text-[#ECE9E3]">não oficial</b>, igual ao WhatsApp Web: basta ler o QR code com o celular. Use um número que você pode
              arriscar — o WhatsApp pode restringir números que enviam muitas mensagens para quem não os tem salvos.
            </p>
          )}

          {session?.last_error && !linked && !offline && <p className="text-[12px] text-[#F0333D]">{session.last_error}</p>}

          <div className="flex flex-wrap gap-2">
            {linked ? (
              <button type="button" onClick={() => request(false)} disabled={pending} className={BTN_GHOST}>
                <X size={13} /> Desconectar
              </button>
            ) : (
              <button type="button" onClick={() => request(true)} disabled={pending || checking || offline} className={cn(BTN_PRIMARY, 'bg-[#16A34A] hover:bg-[#15803D]')}>
                {pending ? <Loader2 size={15} className="animate-spin" /> : <QrCode size={15} />} {st === 'qr' ? 'Gerar novo QR code' : 'Gerar QR code'}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

// ===========================================================================
// 2) Público do disparo (base da Prospecção/SDR + números colados)
// ===========================================================================
function PublicoCard({
  ws,
  leads,
  setLeads,
  selected,
  setSelected,
  flash,
}: {
  ws: string
  leads: ProspectLead[]
  setLeads: (f: (l: ProspectLead[]) => ProspectLead[]) => void
  selected: Set<string>
  setSelected: (s: Set<string>) => void
  flash: (t: string) => void
}) {
  const [view, setView] = useState<'disponiveis' | 'todos'>('disponiveis')
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [busy, start] = useTransition()

  const available = leads.filter((l) => l.status === 'novo')
  const shown = view === 'disponiveis' ? available : leads
  const selectable = (l: ProspectLead) => l.status !== 'opt_out' && l.status !== 'invalido'
  const selectableShown = shown.filter(selectable)
  const allShownSelected = selectableShown.length > 0 && selectableShown.every((l) => selected.has(l.id))

  function toggle(id: string) {
    const s = new Set(selected)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    setSelected(s)
  }
  function toggleAll() {
    const s = new Set(selected)
    for (const l of selectableShown) {
      if (allShownSelected) s.delete(l.id)
      else s.add(l.id)
    }
    setSelected(s)
  }
  function addNumbers() {
    start(async () => {
      const r = await addManualLeadsAction(ws, text)
      if (!r.ok) return flash(r.error)
      const ids = new Set(r.leads.map((l) => l.id))
      setLeads((prev) => [...r.leads, ...prev.filter((p) => !ids.has(p.id))])
      const s = new Set(selected)
      for (const l of r.leads) if (selectable(l)) s.add(l.id)
      setSelected(s)
      setText('')
      setAdding(false)
      flash(`${r.added} contato(s) novo(s) adicionado(s)${r.ignored ? ` · ${r.ignored} já estavam na base` : ''}.`)
    })
  }

  return (
    <section className={cn(CARD, 'mb-6')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="uc-title flex items-center gap-2 text-[18px] text-[#F7F5F1]">
          <Users size={18} className="text-[#D7141F]" /> Público do disparo
        </h2>
        <button type="button" onClick={() => setAdding((v) => !v)} className={BTN_GHOST}>
          <Plus size={13} /> Adicionar números
        </button>
      </div>
      <p className="mb-3 text-[12px] leading-relaxed text-[#8E8A86]">
        Empresas que você já tem na base (Prospecção e SDR). Quem pediu para sair nunca entra no público. Para trazer mais contatos, use o
        menu <b className="text-[#CFCBC4]">Prospecção</b> ou cole números aqui.
      </p>

      {adding && (
        <div className="mb-4 rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] p-3">
          <FieldLabel>Um contato por linha — “Nome; telefone” ou só o telefone (DDD + número)</FieldLabel>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            placeholder={'Pizzaria do Zé; (61) 99999-8888\n61 98888-7777'}
            className="w-full rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 py-2 font-mono text-[12px] text-[#ECE9E3] outline-none placeholder:text-[#85817C] focus:border-[#D7141F]"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className={BTN_GHOST}>
              Cancelar
            </button>
            <button type="button" onClick={addNumbers} disabled={busy || text.trim().length < 8} className={BTN_PRIMARY}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Adicionar ao público
            </button>
          </div>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] p-0.5">
          {(
            [
              ['disponiveis', `Nunca contatados (${available.length})`],
              ['todos', `Todos (${leads.length})`],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn('rounded-[5px] px-3 py-1.5 text-[12px] font-semibold', view === v ? 'bg-[#D7141F] text-white' : 'text-[#8E8A86] hover:text-[#ECE9E3]')}
            >
              {l}
            </button>
          ))}
        </div>
        <p className="font-mono text-[12px] text-[#ECE9E3]">
          <b className="text-[#4ADE80]">{selected.size}</b> no público do disparo
        </p>
      </div>

      <div className="max-h-[360px] overflow-auto rounded-[6px] border border-[#222225]">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead className="sticky top-0 z-10 bg-[#0E0E10] [&_th]:bg-[#0E0E10]">
            <tr className="border-b border-[#1C1C1F] bg-[#0E0E10] font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#8E8A86]">
              <th className="w-10 px-3 py-2.5">
                <input type="checkbox" aria-label="Selecionar todos" checked={allShownSelected} onChange={toggleAll} className="accent-[#D7141F]" />
              </th>
              <th className="px-3 py-2.5">Empresa</th>
              <th className="px-3 py-2.5">Tipo</th>
              <th className="px-3 py-2.5">Telefone</th>
              <th className="px-3 py-2.5">Cidade</th>
              <th className="px-3 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className="border-b border-[#18181B] bg-[#111113] text-[12px] last:border-b-0 hover:bg-[#131315]">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Selecionar ${l.name}`}
                    disabled={!selectable(l)}
                    checked={selected.has(l.id)}
                    onChange={() => toggle(l.id)}
                    className="accent-[#D7141F]"
                  />
                </td>
                <td className="px-3 py-2 font-semibold text-[#ECE9E3]">
                  {l.name}
                  {l.address && <span className="block text-[11px] font-normal text-[#85817C]">{l.address}</span>}
                </td>
                <td className="px-3 py-2 text-[#CFCBC4]">{l.category ?? '—'}</td>
                <td className="px-3 py-2 font-mono text-[#CFCBC4]">{fmtPhone(l.phone)}</td>
                <td className="px-3 py-2 text-[#CFCBC4]">{[l.city, l.uf].filter(Boolean).join('/') || '—'}</td>
                <td className="px-3 py-2">
                  <Pill tone={LEAD_STATUS[l.status].tone}>{LEAD_STATUS[l.status].label}</Pill>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="bg-[#111113] px-3 py-10 text-center text-[12px] text-[#85817C]">
                  {leads.length === 0 ? 'Nenhum contato ainda. Cole números em “Adicionar números” ou traga empresas da Prospecção.' : 'Nada nesta visão.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// ===========================================================================
// 3) Mensagem + agenda + intervalo
// ===========================================================================
function CampaignForm({
  ws,
  selected,
  leads,
  onCreated,
  flash,
}: {
  ws: string
  selected: Set<string>
  leads: ProspectLead[]
  onCreated: () => void
  flash: (t: string) => void
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [startDate, setStartDate] = useState(todaySP())
  const [days, setDays] = useState<Set<number>>(new Set([1, 2, 3, 4, 5]))
  const [windowStart, setWindowStart] = useState('09:00')
  const [windowEnd, setWindowEnd] = useState('18:00')
  const [preset, setPreset] = useState<(typeof INTERVALS)[number]['key']>('seguro')
  const [customMin, setCustomMin] = useState(60)
  const [customMax, setCustomMax] = useState(180)
  const [dailyLimit, setDailyLimit] = useState(40)

  const p = INTERVALS.find((i) => i.key === preset)!
  const min = preset === 'custom' ? customMin : p.min
  const max = preset === 'custom' ? customMax : p.max
  const audience = leads.filter((l) => selected.has(l.id)).length
  const perDayByWindow = (() => {
    const [h1, m1] = windowStart.split(':').map(Number)
    const [h2, m2] = windowEnd.split(':').map(Number)
    const minutes = h2! * 60 + m2! - (h1! * 60 + m1!)
    return minutes > 0 && max > 0 ? Math.floor((minutes * 60) / ((min + max) / 2 + 4)) : 0
  })()
  const perDay = Math.max(0, Math.min(dailyLimit, perDayByWindow))
  const daysNeeded = perDay > 0 ? Math.ceil(audience / perDay) : 0
  const preview = message.replace(/\{nome\}/gi, leads.find((l) => selected.has(l.id))?.name ?? 'Restaurante Exemplo')

  function toggleDay(d: number) {
    const s = new Set(days)
    if (s.has(d)) s.delete(d)
    else s.add(d)
    setDays(s)
  }

  function submit(startNow = false) {
    start(async () => {
      const r = await createCampaignAction(ws, {
        name: name.trim() || `Disparo food · ${new Intl.DateTimeFormat('pt-BR').format(new Date())}`,
        message,
        start_date: startDate,
        days_of_week: Array.from(days),
        window_start: windowStart,
        window_end: windowEnd,
        interval_min_seconds: min,
        interval_max_seconds: max,
        daily_limit: dailyLimit,
        lead_ids: Array.from(selected),
        start_now: startNow,
      })
      if (!r.ok) return flash(r.error)
      flash(startNow ? `Disparo iniciado para ${r.total} empresa(s)!` : `Disparo agendado para ${r.total} empresa(s).`)
      setMessage('')
      setName('')
      onCreated()
      router.refresh()
    })
  }

  const invalid = audience === 0 || !message.trim() || days.size === 0 || windowEnd <= windowStart || min < 20 || max < min

  return (
    <section className={cn(CARD, 'mb-6')}>
      <h2 className="uc-title mb-4 flex items-center gap-2 text-[18px] text-[#F7F5F1]">
        <CalendarClock size={18} className="text-[#D7141F]" /> Mensagem e agendamento
      </h2>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <label className="block">
            <FieldLabel>Nome do disparo (opcional)</FieldLabel>
            <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Food Campinas — novembro" maxLength={120} />
          </label>
          <label className="block">
            <FieldLabel>Mensagem · use {'{nome}'} para o nome da empresa</FieldLabel>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={7}
              maxLength={2000}
              placeholder={'Olá, {nome}! Tudo bem?\nSou da Undercut, ajudamos restaurantes a vender mais no delivery…\n\nSe não quiser receber mensagens, responda SAIR.'}
              className="w-full rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] p-3 text-[13px] text-[#ECE9E3] outline-none placeholder:text-[#85817C] focus:border-[#D7141F]"
            />
            <span className="mt-1 block text-right font-mono text-[10px] text-[#85817C]">{message.length}/2000</span>
          </label>
          {message.trim() && (
            <div>
              <FieldLabel>Prévia</FieldLabel>
              <div className="whitespace-pre-wrap rounded-[8px] bg-[#0B3D2E] px-3 py-2 text-[13px] text-[#E7FFE9]">{preview}</div>
            </div>
          )}
          {!/sair/i.test(message) && message.trim() && (
            <p className="text-[11px] text-[#FBBF24]">Dica: inclua “responda SAIR para não receber mais” — o Undercut respeita o pedido automaticamente (LGPD).</p>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <FieldLabel>Dias da semana</FieldLabel>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => (
                <button
                  key={d.v}
                  type="button"
                  aria-pressed={days.has(d.v)}
                  onClick={() => toggleDay(d.v)}
                  className={cn(
                    'h-[34px] w-[46px] rounded-[5px] border text-[12px] font-semibold',
                    days.has(d.v) ? 'border-[#D7141F] bg-[#D7141F] text-white' : 'border-[#2A2A2E] text-[#8E8A86] hover:text-[#ECE9E3]',
                  )}
                >
                  {d.l}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label>
              <FieldLabel>Começa em</FieldLabel>
              <input type="date" className={INPUT} value={startDate} min={todaySP()} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label>
              <FieldLabel>Das</FieldLabel>
              <input type="time" className={INPUT} value={windowStart} onChange={(e) => setWindowStart(e.target.value)} />
            </label>
            <label>
              <FieldLabel>Até</FieldLabel>
              <input type="time" className={INPUT} value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} />
            </label>
          </div>
          <label className="block">
            <FieldLabel>Intervalo entre cada envio</FieldLabel>
            <select className={cn(INPUT, 'cursor-pointer')} value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>
              {INTERVALS.map((i) => (
                <option key={i.key} value={i.key}>
                  {i.label}
                </option>
              ))}
            </select>
          </label>
          {preset === 'custom' && (
            <div className="grid grid-cols-2 gap-2">
              <label>
                <FieldLabel>Mínimo (segundos)</FieldLabel>
                <input type="number" min={20} max={3600} className={INPUT} value={customMin} onChange={(e) => setCustomMin(Number(e.target.value))} />
              </label>
              <label>
                <FieldLabel>Máximo (segundos)</FieldLabel>
                <input type="number" min={20} max={3600} className={INPUT} value={customMax} onChange={(e) => setCustomMax(Number(e.target.value))} />
              </label>
            </div>
          )}
          <label className="block">
            <FieldLabel>Limite de envios por dia (número inteiro)</FieldLabel>
            <input type="number" min={1} max={300} className={INPUT} value={dailyLimit} onChange={(e) => setDailyLimit(Number(e.target.value))} />
          </label>

          <div className="rounded-[5px] border border-[#2A2A2E] bg-[#0B0B0C] p-3 text-[12px] leading-relaxed text-[#CFCBC4]">
            <p>
              Público: <b className="text-[#ECE9E3]">{audience}</b> empresa(s) · intervalo aleatório de <b>{min}</b> a <b>{max}</b> s
            </p>
            <p>
              ≈ <b>{perDay}</b> envios/dia → {audience > 0 && perDay > 0 ? <b>{daysNeeded} dia(s) de disparo</b> : '—'}
            </p>
            {(min < 45 || dailyLimit > 80) && (
              <p className="mt-1 flex gap-1.5 text-[#FBBF24]">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" /> Ritmo agressivo: aumenta o risco de o WhatsApp bloquear o número.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => submit(true)}
              disabled={pending || invalid}
              className={cn(BTN_PRIMARY, 'w-full py-2.5 bg-[#16A34A] hover:bg-[#15803D] shadow-md shadow-[#16A34A]/20')}
            >
              {pending ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />} Iniciar disparo agora
            </button>
            <button
              type="button"
              onClick={() => submit(false)}
              disabled={pending || invalid}
              className={cn(BTN_GHOST, 'w-full justify-center py-2 text-[12px]')}
            >
              <CalendarClock size={14} /> Agendar para a janela configurada
            </button>
          </div>
          {audience === 0 && <p className="text-center text-[11px] text-[#85817C]">Selecione o público acima para liberar o disparo.</p>}
        </div>
      </div>

      <div className="mt-5 flex gap-3 rounded-[6px] border border-[#D7141F]/40 bg-[#1F0D0F]/60 p-4">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#F0333D]" />
        <div className="text-[12px] leading-relaxed text-[#FFB199]">
          <p className="font-bold text-[#F0333D]">Para não perder o número</p>
          Conexão não oficial: o WhatsApp pode banir números que mandam muitas mensagens para quem não tem o contato salvo. Comece com 20–40 por
          dia num número “aquecido” (com conversas reais), mantenha intervalos longos, personalize com {'{nome}'} e sempre ofereça a opção SAIR.
          Respostas “SAIR/PARAR” tiram a empresa do público automaticamente.
        </div>
      </div>
    </section>
  )
}

// ===========================================================================
// 4) Disparos agendados
// ===========================================================================
function CampaignList({ ws, campaigns, canManage, flash }: { ws: string; campaigns: Campaign[]; canManage: boolean; flash: (t: string) => void }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  // Atualiza o progresso enquanto houver disparo ativo.
  const active = campaigns.some((c) => c.status === 'enviando' || c.status === 'agendada')
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => router.refresh(), 15_000)
    return () => window.clearInterval(id)
  }, [active, router])

  function triggerNow(id: string) {
    start(async () => {
      const r = await triggerCampaignNowAction(ws, id)
      if (!r.ok) return flash(r.error)
      flash('Disparo ativado! Os envios começam agora (dentro da janela de horário).')
      router.refresh()
    })
  }

  function set(id: string, status: 'pausada' | 'agendada' | 'cancelada') {
    if (status === 'cancelada' && !window.confirm('Cancelar este disparo? Os envios pendentes não serão feitos.')) return
    start(async () => {
      const r = await setCampaignStatusAction(ws, id, status)
      if (!r.ok) return flash(r.error)
      router.refresh()
    })
  }

  const dayLabel = (d: number[]) => DAYS.filter((x) => d.includes(x.v)).map((x) => x.l).join(', ')

  return (
    <section>
      <h2 className="uc-title mb-3 text-[18px] text-[#F7F5F1]">Disparos agendados</h2>
      <div className="overflow-x-auto rounded-[6px] border border-[#222225]">
        <table className="w-full min-w-[820px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[#1C1C1F] bg-[#0E0E10] font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#8E8A86]">
              <th className="px-3 py-2.5">Disparo</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Progresso</th>
              <th className="px-3 py-2.5">Agenda</th>
              <th className="px-3 py-2.5">Próximo envio</th>
              {canManage && <th className="px-3 py-2.5 text-right">Ações</th>}
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => {
              const pct = c.total > 0 ? Math.round(((c.sent_count + c.failed_count) / c.total) * 100) : 0
              return (
                <tr key={c.id} className="border-b border-[#18181B] bg-[#111113] align-top text-[12px] last:border-b-0">
                  <td className="px-3 py-2.5">
                    <span className="font-semibold text-[#ECE9E3]">{c.name}</span>
                    <span className="block max-w-[280px] truncate text-[11px] text-[#85817C]">{c.message}</span>
                    {c.last_error && <span className="block text-[11px] text-[#F0333D]">{c.last_error}</span>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Pill tone={CAMPAIGN_STATUS[c.status].tone}>{CAMPAIGN_STATUS[c.status].label}</Pill>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="mb-1 h-1.5 w-[140px] overflow-hidden rounded-full bg-[#1C1C1F]">
                      <div className="h-full bg-[#22C55E]" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-[11px] text-[#CFCBC4]">
                      {c.sent_count}/{c.total} enviados{c.failed_count > 0 ? ` · ${c.failed_count} falhas` : ''}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-[#CFCBC4]">
                    {dayLabel(c.days_of_week)} · {c.window_start.slice(0, 5)}–{c.window_end.slice(0, 5)}
                    <span className="block text-[#85817C]">
                      a partir de {c.start_date.split('-').reverse().join('/')} · {c.interval_min_seconds}–{c.interval_max_seconds}s · máx {c.daily_limit}/dia
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-[#CFCBC4]">{c.status === 'enviando' || c.status === 'agendada' ? fmtDateTime(c.next_send_at) : '—'}</td>
                  {canManage && (
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {c.status === 'agendada' && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => triggerNow(c.id)}
                            className="inline-flex items-center gap-1 rounded-[4px] bg-[#16A34A] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#15803D] disabled:opacity-40"
                          >
                            <Play size={11} /> Disparar agora
                          </button>
                        )}
                        {c.status === 'pausada' && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => triggerNow(c.id)}
                            className="inline-flex items-center gap-1 rounded-[4px] bg-[#16A34A] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#15803D] disabled:opacity-40"
                          >
                            <Play size={11} /> Retomar
                          </button>
                        )}
                        {c.status === 'enviando' && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => set(c.id, 'pausada')}
                            className={cn(BTN_GHOST, 'border-[#F59E0B]/50 text-[#FBBF24] hover:border-[#F59E0B]')}
                          >
                            <Pause size={12} /> Pausar
                          </button>
                        )}
                        {(c.status === 'agendada' || c.status === 'enviando' || c.status === 'pausada') && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => set(c.id, 'cancelada')}
                            className={BTN_GHOST}
                          >
                            <X size={12} /> Cancelar
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
            {campaigns.length === 0 && (
              <tr>
                <td colSpan={canManage ? 6 : 5} className="bg-[#111113] px-3 py-10 text-center text-[12px] text-[#85817C]">
                  Nenhum disparo ainda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
