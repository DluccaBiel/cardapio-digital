'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  approvePixAction,
  cancelPixAction,
  pastePixAction,
  pixAssistAction,
  pixTickAction,
  requestPixAction,
  retryPixAction,
  saveConfigAction,
  saveRuleAction,
  sendTestAction,
  setAmountAction,
} from '@/app/a/[ws]/abastecimento-pix/actions'
import { cn, Modal } from '@/components/hub/ui'
import { formatBRL, pl } from '@/lib/format'
import { extensionOnline, pixInsights, type Insight } from '@/lib/pix/assistant'
import { AUTO_HOUR, daysText, pixMessage, WEEKDAYS, type PixRule } from '@/lib/pix/rules'
import type { PixAccount } from '@/lib/pix/service'

export type TopupView = {
  id: string
  accountId: string
  clientId: string
  externalId: string
  accountName: string
  clientName: string
  groupJid: string
  groupName: string
  amount: number
  origin: string
  status: string
  codeEnd: string | null
  via: string | null
  expiresAt: string | null
  sentAt: string | null
  error: string | null
  updatedAt: string
  createdAt: string
  approvedAt: string | null
}

export type PixLive = { extensionSeenAt: string | null; whatsappOk: boolean | null; whatsappCheckedAt: string | null; aiReady: boolean }

const box = 'rounded-[18px] border border-[#222225] bg-[linear-gradient(180deg,#131316_0%,#0F0F11_100%)]'
const input = 'h-10 rounded-full border border-[#2A2A2E] bg-[#0B0B0C] px-3.5 text-[14px] text-[#ECE9E3] outline-none focus:border-[#D7141F] disabled:opacity-50 md:h-9 md:text-[13px]'
const ghost = 'inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[#2A2A2E] bg-white/[0.02] px-4 text-[12px] font-semibold text-[#ECE9E3] transition hover:border-[#D7141F] hover:bg-[#D7141F]/10 disabled:opacity-40 md:h-9'
const primary = 'inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border-0 bg-[linear-gradient(180deg,#E2202B_0%,#B5121B_100%)] px-5 text-[13px] font-bold text-white shadow-[0_6px_22px_-8px_#D7141F] transition hover:brightness-110 disabled:opacity-40 disabled:shadow-none md:h-10'
const chip = (on: boolean) => cn('inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[12px] font-semibold transition', on ? 'border-[#D7141F] bg-[#D7141F]/15 text-white' : 'border-[#2A2A2E] bg-white/[0.02] text-[#AFAAA3] hover:border-[#D7141F]/50 hover:text-white')
const check = 'h-5 w-5 cursor-pointer rounded-full accent-[#D7141F] md:h-4 md:w-4'
const mono = 'font-mono text-[10px] uppercase tracking-[0.12em]'
const ORIGIN: Record<string, string> = { saldo: 'Saldo baixo', diario: 'Diário', manual: 'Gerado na Meta' }
const TONE: Record<Insight['tone'], string> = { danger: 'text-[#FF5A64]', warn: 'text-[#FBBF24]', info: 'text-[#60A5FA]', ok: 'text-[#34D399]' }
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
const ago = (iso: string | null, now: number) => {
  if (!iso) return 'nunca'
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : m < 48 * 60 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} dias`
}
const parseMoney = (s: string): number => Number(s.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
const showMoney = (n: number) => n.toFixed(2).replace('.', ',')
/** Mesma tela de cobrança que a extensão abre (no celular pode abrir o app do Facebook). */
const metaBillingUrl = (id: string) => `https://adsmanager.facebook.com/adsmanager/billing_hub/accounts/details?asset_id=${id}&act=${id}&payment_account_id=${id}`

type Job = { label: string; done: number; total: number; started: number; detail?: string }
type Result = { ok: boolean; error?: string }

export function PixScreen({ ws, error, accounts, open, history, config, testGroups, live }: {
  ws: string
  error: string | null
  accounts: PixAccount[]
  open: TopupView[]
  history: TopupView[]
  config: { message: string; testGroupJid: string | null }
  testGroups: { jid: string; name: string }[]
  live: PixLive
}) {
  const router = useRouter()
  const [job, setJob] = useState<Job | null>(null)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [pickW, setPickW] = useState<Record<string, boolean>>({})
  const [cancelList, setCancelList] = useState<TopupView[] | null>(null)
  const [view, setView] = useState<'precisam' | 'zeradas' | 'baixo' | 'todas' | null>(null)
  const [ok, setOk] = useState<Record<string, boolean>>({})
  const [rule, setRule] = useState<PixAccount | null>(null)
  const [paste, setPaste] = useState<{ accountId: string; amount: string } | null>(null)
  const [genId, setGenId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<TopupView[] | null>(null)
  const [cfg, setCfg] = useState(config)
  const [waLive, setWaLive] = useState<boolean | null>(live.whatsappOk)
  const [ai, setAi] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const busy = job !== null
  const noteTimer = useRef<number>()

  useEffect(() => setWaLive(live.whatsappOk), [live.whatsappOk])
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  const say = (text: string, bad = false) => {
    setNote({ text, bad })
    window.clearTimeout(noteTimer.current)
    noteTimer.current = window.setTimeout(() => setNote(null), 9000)
  }

  /** Faz uma ação por item, mostrando "i de N · %". Para no primeiro erro de sessão. */
  async function batch<I, T extends Result>(label: string, items: I[], fn: (i: I) => Promise<T>, nameOf: (i: I) => string): Promise<{ done: number; errors: string[]; results: T[] }> {
    const errors: string[] = []
    const results: T[] = []
    let done = 0
    setJob({ label, done: 0, total: items.length, started: Date.now() })
    try {
      for (const [n, it] of items.entries()) {
        setJob({ label, done: n, total: items.length, started: Date.now(), detail: nameOf(it) })
        try {
          const r = await fn(it)
          results.push(r)
          if (r.ok) done += 1
          else errors.push(r.error ?? `${nameOf(it)}: não consegui.`)
          if (!r.ok && /Sess[aã]o expirada|Somente dono/.test(r.error ?? '')) break
        } catch {
          errors.push(`${nameOf(it)}: sem resposta do servidor.`)
        }
      }
      setJob({ label, done: items.length, total: items.length, started: Date.now(), detail: 'Concluído' })
      await new Promise((r) => setTimeout(r, 500))
    } finally {
      setJob(null)
      router.refresh()
    }
    return { done, errors, results }
  }

  /** Ação única: barra sobe até ~90% enquanto espera e fecha em 100%. */
  async function run<T extends Result>(label: string, fn: () => Promise<T>, onDone: (r: T) => string | void) {
    setJob({ label, done: 0, total: 1, started: Date.now() })
    try {
      const r = await fn()
      setJob({ label, done: 1, total: 1, started: Date.now() })
      const m = r.ok ? onDone(r) : r.error ?? 'Não consegui concluir.'
      if (m) say(m, !r.ok)
      router.refresh()
      return r.ok
    } catch {
      say('Sem resposta do servidor. Atualize a página antes de tentar de novo.', true)
      return false
    } finally {
      setJob(null)
    }
  }

  const waiting = open.filter((t) => t.status === 'aguardando_pix')
  const ready = open.filter((t) => t.status === 'recebido')
  const sending = open.filter((t) => t.status === 'agendado' || t.status === 'enviando')
  const failed = open.filter((t) => t.status === 'falhou')
  const busyAccounts = useMemo(() => new Set(open.filter((t) => t.status !== 'falhou').map((t) => t.accountId)), [open])
  const extOn = extensionOnline(live.extensionSeenAt, now)
  // Sempre o pedido ATUAL (valor pode ter mudado); se já chegou ou foi cancelado, o modal fecha.
  const gen = genId ? waiting.find((t) => t.id === genId) ?? null : null
  const modalError = note?.bad ? note.text : null

  // Lote de envio = o que está saindo + o que já saiu desde a aprovação mais antiga desse lote.
  const since = sending.map((t) => t.approvedAt ?? t.updatedAt).sort()[0]
  const sentInBatch = since ? history.filter((t) => t.status === 'enviado' && t.sentAt && t.sentAt >= since).length : 0

  // Enquanto houver envio aprovado, a tela aberta faz o trabalho; senão só procura Pix novos.
  const hasSending = sending.length > 0
  const hasWaiting = waiting.length > 0
  useEffect(() => {
    let alive = true
    const tick = async () => {
      if (hasSending) {
        const r = await pixTickAction(ws).catch(() => null)
        if (alive && r?.ok) setWaLive(r.connected)
      }
      if (alive && !document.hidden) router.refresh()
    }
    if (hasSending) void tick()
    const id = window.setInterval(tick, hasSending ? 10_000 : hasWaiting ? 8_000 : 20_000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSending, hasWaiting, ws])

  const amountOf = (a: PixAccount) => amounts[a.id] ?? (a.suggestion.amount > 0 ? showMoney(a.suggestion.amount) : '')
  const isPicked = (a: PixAccount) => !a.problem && !a.sentToday && !busyAccounts.has(a.id) && (picked[a.id] ?? false)
  const selected = accounts.filter((a) => isPicked(a) && parseMoney(amountOf(a)) >= 1)
  const toSend = ready.filter((t) => ok[t.id] ?? true)
  // Já abastecida hoje: fica com a tag "Enviado hoje" e não entra em "Precisam de Pix" (só um por conta por dia).
  const zeradas = accounts.filter((a) => a.suggestion.level === 'zerada' && !a.sentToday)
  const baixas = accounts.filter((a) => a.suggestion.level === 'baixo' && !a.sentToday)
  const sentTodayOf = new Map(accounts.filter((a) => a.sentToday).map((a) => [a.id, a.sentToday!]))
  const sentToday = accounts.filter((a) => a.sentToday)
  const needs = zeradas.length + baixas.length
  const curView = view ?? (needs ? 'precisam' : 'todas')
  const shown = curView === 'todas' ? accounts : curView === 'zeradas' ? zeradas : curView === 'baixo' ? baixas : [...zeradas, ...baixas]
  const selectable = (a: PixAccount) => !a.problem && !a.sentToday && !busyAccounts.has(a.id)
  const pickAll = (list: PixAccount[], on: boolean) => setPicked((cur) => ({ ...cur, ...Object.fromEntries(list.filter(selectable).map((a) => [a.id, on])) }))
  const shownPickable = shown.filter(selectable)
  const allShownPicked = shownPickable.length > 0 && shownPickable.every((a) => picked[a.id])
  const pickedWaiting = waiting.filter((t) => pickW[t.id])
  const total = (l: { amount: number }[]) => l.reduce((s, x) => s + x.amount, 0)
  const oldest = accounts.map((a) => a.syncedAt).filter(Boolean).sort()[0] as string | undefined
  const stale = oldest ? now - Date.parse(oldest) > 3 * 3_600_000 : false

  const insights = pixInsights({
    now,
    extensionSeenAt: live.extensionSeenAt,
    whatsappOk: waLive,
    stale,
    accounts: accounts.map((a) => ({ clientName: a.clientName ?? a.name, due: a.suggestion.due, daysLeft: a.suggestion.daysLeft, amount: a.suggestion.amount, problem: a.problem, busy: busyAccounts.has(a.id) })),
    waiting: waiting.map((t) => ({ clientName: t.clientName, createdAt: t.createdAt })),
    ready: ready.map((t) => ({ clientName: t.clientName, expiresAt: t.expiresAt })),
    sending: sending.length,
    failed: failed.length,
  })

  const requestSelected = async () => {
    const list = selected.map((a) => ({ a, amount: parseMoney(amountOf(a)) }))
    const r = await batch('Criando pedidos de Pix', list, (x) => requestPixAction(ws, [{ accountId: x.a.id, amount: x.amount }]).then((r) => (r.ok && r.errors.length ? { ok: false, error: r.errors[0] } : r)), (x) => x.a.clientName ?? x.a.name)
    setPicked({})
    say(`${r.done} ${pl(r.done, 'pedido')} ${pl(r.done, 'criado')}.${r.errors.length ? ` ${r.errors[0]}` : extOn ? ' A extensão já vai gerar na Meta.' : ' Gere pelo celular ou abra o Chrome do computador.'}`, r.errors.length > 0)
  }

  const cancelMany = async (list: TopupView[]) => {
    const r = await batch('Cancelando pedidos', list, (t) => cancelPixAction(ws, t.id), (t) => t.clientName)
    setCancelList(null)
    setPickW({})
    say(`${r.done} ${pl(r.done, 'pedido')} ${pl(r.done, 'cancelado')}.${r.errors.length ? ` ${r.errors[0]}` : ''}`, r.errors.length > 0)
  }

  const approve = async (list: TopupView[]) => {
    const r = await batch('Liberando para envio', list, (t) => approvePixAction(ws, [{ id: t.id, updatedAt: t.updatedAt, amount: t.amount, groupJid: t.groupJid, clientId: t.clientId }]).then((r) => (r.ok && r.errors.length ? { ok: false, error: r.errors[0] } : r)), (t) => t.clientName)
    setConfirm(null)
    say(`${r.done} ${pl(r.done, 'liberado')} para envio.${r.errors.length ? ` Bloqueado: ${r.errors.join(' ')}` : ' Sai um a cada ~20 s — pode fechar a tela, o servidor continua enviando.'}`, r.errors.length > 0)
  }

  // Status de agora (barra de baixo): ação do usuário > envio em andamento > extensão gerando > em dia.
  const status: { label: string; pct: number | null; detail?: string; tone: Insight['tone'] } = job
    ? { label: job.label, pct: null, detail: job.total > 1 ? `${Math.min(job.done + 1, job.total)} de ${job.total}${job.detail ? ` · ${job.detail}` : ''}` : job.detail, tone: 'info' }
    : hasSending
      ? { label: `Enviando no WhatsApp · ${sentInBatch} de ${sentInBatch + sending.length}`, pct: Math.round((sentInBatch / (sentInBatch + sending.length)) * 100), detail: waLive === false ? 'WhatsApp desconectado — conecte em Relatórios' : 'Sai um a cada ~20 s. Deixe esta tela aberta.', tone: waLive === false ? 'danger' : 'info' }
      : waiting.length && extOn
        ? { label: `Extensão gerando ${waiting.length} Pix na Meta`, pct: null, detail: 'Chegam aqui sozinhos. Nada é enviado sem o seu OK.', tone: 'info' }
        : waiting.length
          ? { label: `${waiting.length} esperando o Pix da Meta`, pct: 0, detail: 'Extensão parada. Use "Gerar pelo celular" ou abra o Chrome do computador.', tone: 'warn' }
          : ready.length
            ? { label: `${ready.length} ${pl(ready.length, 'pronto')} para conferir`, pct: 100, detail: 'Confira e envie quando quiser.', tone: 'ok' }
            : { label: 'Tudo em dia', pct: 100, tone: 'ok' }

  const mobileCta = toSend.length
    ? { text: `Conferir e enviar ${toSend.length} · ${formatBRL(total(toSend))}`, go: () => setConfirm(toSend) }
    : selected.length
      ? { text: `Pedir Pix de ${selected.length} · ${formatBRL(selected.reduce((s, a) => s + parseMoney(amountOf(a)), 0))}`, go: requestSelected }
      : null

  return (
    <div className="mx-auto w-full max-w-[1500px] px-3 pt-5 sm:px-6 md:px-[30px] md:pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={cn(mono, 'text-[#D7141F]')}>Central de abastecimento</p>
          <h1 className="uc-title text-[28px] text-[#F7F5F1] md:text-[40px]">Abastecimento PIX</h1>
          <p className="mt-1 max-w-[680px] text-[13px] text-[#8E8A86]">Nada é enviado sem o seu OK. Antes de enviar, o sistema confere conta, cliente, grupo, valor e validade.</p>
        </div>
        <button type="button" className={ghost} onClick={() => { setNote(null); setPaste({ accountId: '', amount: '' }) }}>Colar um Pix</button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-[8px] border border-[#D7141F]/40 bg-[#D7141F]/10 p-3 text-[13px] text-[#FFB199]">{error}</p>}

      {/* Painel de status */}
      <div className="mt-5 grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
        <Tile label="Extensão" value={extOn ? 'Ativa' : 'Parada'} sub={`Vista ${ago(live.extensionSeenAt, now)}`} lamp={extOn ? 'ok' : waiting.length ? 'risk' : 'off'} />
        <Tile label="WhatsApp" value={waLive === null ? 'Sem conexão' : waLive ? 'Conectado' : 'Desconectado'} sub={waLive ? 'Pronto para enviar' : 'Conecte em Relatórios'} lamp={waLive ? 'ok' : 'risk'} href={waLive ? undefined : `/a/${ws}/relatorios`} />
        <Tile label="Na Meta" value={String(waiting.length)} sub={waiting.length ? formatBRL(total(waiting)) : 'Nenhum pedido'} lamp={waiting.length ? (extOn ? 'ok' : 'risk') : 'off'} />
        <Tile label="Prontos · saindo" value={`${ready.length} · ${sending.length}`} sub={ready.length + sending.length ? formatBRL(total([...ready, ...sending])) : 'Nada na fila'} lamp={failed.length ? 'risk' : ready.length + sending.length ? 'ok' : 'off'} />
      </div>

      {/* Extensão parada: como instalar (cada pessoa no próprio Chrome, com o próprio login) */}
      {!extOn && <InstallExtension seenBefore={Boolean(live.extensionSeenAt)} />}

      {/* Etapas */}
      <ol className="mt-3 grid list-none grid-cols-3 gap-1.5 p-0 text-center md:gap-3">
        {[
          { n: 1, t: 'Pedir', c: selected.length ? `${selected.length} ${pl(selected.length, 'marcada')}` : `${accounts.length} ${pl(accounts.length, 'conta')}`, href: '#contas', on: selected.length > 0 },
          { n: 2, t: 'Meta gera', c: `${waiting.length} esperando`, href: '#meta', on: waiting.length > 0 },
          { n: 3, t: 'Conferir e enviar', c: `${ready.length} ${pl(ready.length, 'pronto')}`, href: '#prontos', on: ready.length + sending.length > 0 },
        ].map((s) => (
          <li key={s.n}>
            <a href={s.href} className={cn('block rounded-[16px] border px-2 py-2 no-underline transition-colors md:py-2.5', s.on ? 'border-[#D7141F]/60 bg-[#D7141F]/10' : 'border-[#222225] bg-[#0F0F11] hover:border-[#2F2F33]')}>
              <span className={cn(mono, s.on ? 'text-[#FF8A90]' : 'text-[#6F6B66]')}>Etapa {s.n}</span>
              <b className="block text-[12px] text-[#F7F5F1] md:text-[14px]">{s.t}</b>
              <span className="block text-[11px] text-[#8E8A86]">{s.c}</span>
            </a>
          </li>
        ))}
      </ol>

      {/* Assistente */}
      <section className={cn(box, 'relative mt-4 overflow-hidden p-4')}>
        <div className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-[#D7141F]/10 blur-3xl" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#F7F5F1]"><span aria-hidden className="text-[#D7141F]">✦</span> Assistente</h2>
          {live.aiReady && (
            <button type="button" className={ghost} disabled={busy} onClick={() => run('A IA está analisando as contas', () => pixAssistAction(ws), (r) => { if (r.ok) setAi(r.text) })}>
              {ai ? 'Analisar de novo' : 'Pedir análise da IA'}
            </button>
          )}
        </div>
        {ai && <div className="mt-3 whitespace-pre-line rounded-[8px] border border-[#D7141F]/30 bg-[#D7141F]/5 p-3 text-[13px] leading-relaxed text-[#ECE9E3]">{ai}</div>}
        <ul className="m-0 mt-3 list-none space-y-1.5 p-0">
          {insights.map((i, n) => (
            <li key={n} className="flex items-start gap-2.5 text-[13px] text-[#D8D4CD]">
              <span className={cn('uc-lamp mt-[6px]', TONE[i.tone], i.tone === 'danger' ? 'uc-lamp-blink' : i.tone === 'ok' ? 'uc-lamp-soft' : '')} />
              <span>{i.text}</span>
            </li>
          ))}
        </ul>
        {!live.aiReady && <p className="mt-2 text-[11px] text-[#6F6B66]">Dicas automáticas pelas regras. Para a análise escrita da IA, cadastre ANTHROPIC_API_KEY na Vercel.</p>}
      </section>

      {/* 3. Prontos */}
      <section id="prontos" className={cn(box, 'mt-4 scroll-mt-4 p-4', ready.length > 0 && 'border-[#34D399]/50')}>
        <Head n={3} title="Conferir e enviar" count={ready.length}>
          <button type="button" className={cn(primary, 'hidden md:block')} disabled={busy || !toSend.length} onClick={() => setConfirm(toSend)}>
            Conferir e enviar {toSend.length} · {formatBRL(total(toSend))}
          </button>
        </Head>
        {ready.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#8E8A86]">Os Pix gerados na Meta aparecem aqui para você conferir.</p>
        ) : (
          <List
            items={ready}
            now={now}
            extOn={extOn} sentOf={sentTodayOf}
            left={(t) => <input type="checkbox" className={check} aria-label={`Enviar ${t.clientName}`} checked={ok[t.id] ?? true} onChange={(e) => setOk({ ...ok, [t.id]: e.target.checked })} />}
            right={(t) => <button type="button" className={ghost} disabled={busy} onClick={() => run(`Cancelando ${t.clientName}`, () => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>}
          />
        )}
        {sending.length > 0 && (
          <div className="mt-4 border-t border-[#222225] pt-3">
            <p className="text-[13px] font-bold text-[#FCD34D]">Saindo agora ({sending.length}). Deixe esta tela aberta: sai um a cada ~20 segundos.</p>
            <List items={sending} now={now} extOn={extOn} sentOf={sentTodayOf} right={(t) => (t.status === 'agendado' ? <button type="button" className={ghost} disabled={busy} onClick={() => run(`Cancelando ${t.clientName}`, () => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button> : <span className="text-[12px] text-[#FCD34D]">Enviando…</span>)} />
          </div>
        )}
        {failed.length > 0 && (
          <div className="mt-4 border-t border-[#222225] pt-3">
            <p className="text-[13px] font-bold text-[#FF8A90]">Não enviados ({failed.length})</p>
            <List
              items={failed}
              now={now}
              extOn={extOn} sentOf={sentTodayOf}
              right={(t) => (
                <span className="flex gap-2">
                  <button type="button" className={ghost} disabled={busy} onClick={() => run(`Voltando ${t.clientName} para conferência`, () => retryPixAction(ws, t.id), () => 'Voltou para conferência. Antes de enviar, veja no grupo se ele já chegou.')}>Conferir de novo</button>
                  <button type="button" className={ghost} disabled={busy} onClick={() => run(`Cancelando ${t.clientName}`, () => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>
                </span>
              )}
            />
          </div>
        )}
      </section>

      {/* 2. Meta */}
      <section id="meta" className={cn(box, 'mt-4 scroll-mt-4 p-4')}>
        <Head n={2} title="Esperando o Pix da Meta" count={waiting.length}>
          {waiting.length > 0 && <span className={cn('flex items-center gap-2 text-[12px]', extOn ? 'text-[#6EE7B7]' : 'text-[#FCD34D]')}><span className={cn('uc-lamp', extOn ? 'uc-lamp-soft' : 'uc-lamp-blink')} />{extOn ? 'Extensão gerando sozinha' : 'Extensão parada — gere pelo celular'}</span>}
        </Head>
        {waiting.length > 1 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className={chip(pickedWaiting.length === waiting.length)} disabled={busy} onClick={() => setPickW(pickedWaiting.length === waiting.length ? {} : Object.fromEntries(waiting.map((t) => [t.id, true])))}>
              {pickedWaiting.length === waiting.length ? 'Desmarcar todos' : `Marcar todos (${waiting.length})`}
            </button>
            {pickedWaiting.length > 0 && (
              <button type="button" className={cn(ghost, 'border-[#FF5A64]/50 text-[#FFB3B8] hover:border-[#FF5A64]')} disabled={busy} onClick={() => setCancelList(pickedWaiting)}>
                Cancelar {pickedWaiting.length} · {formatBRL(total(pickedWaiting))}
              </button>
            )}
          </div>
        )}
        {waiting.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#8E8A86]">Nenhum pedido aberto.</p>
        ) : (
          <>
            {extOn && <div className="uc-progress-indet mt-3 h-[3px] rounded-full bg-[#1A1A1D]" aria-hidden />}
            <List
              items={waiting}
              now={now}
              extOn={extOn} sentOf={sentTodayOf}
              left={(t) => <input type="checkbox" className={check} aria-label={`Marcar ${t.clientName}`} disabled={busy} checked={pickW[t.id] ?? false} onChange={(e) => setPickW({ ...pickW, [t.id]: e.target.checked })} />}
              amount={(t) => <AmountEdit key={`${t.id}-${t.amount}`} value={t.amount} disabled={busy} onSave={(v) => run(`Mudando o valor de ${t.clientName}`, () => setAmountAction(ws, t.id, v), () => 'Valor alterado.')} />}
              right={(t) => (
                <span className="flex flex-wrap gap-2">
                  <button type="button" className={cn(ghost, 'border-[#D7141F]/60 text-[#FFD9DB]')} disabled={busy} onClick={() => { setNote(null); setGenId(t.id) }}>Gerar pelo celular</button>
                  <button type="button" className={ghost} disabled={busy} onClick={() => run(`Cancelando ${t.clientName}`, () => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>
                </span>
              )}
            />
          </>
        )}
      </section>

      {/* 1. Contas */}
      <section id="contas" className={cn(box, 'mt-4 scroll-mt-4 p-4')}>
        <Head n={1} title="Contas Pix" count={accounts.length} sub={needs ? `${zeradas.length} ${pl(zeradas.length, 'zerada')} · ${baixas.length} com saldo baixo. Marque as que quer abastecer e confira o valor.` : 'Nenhuma conta zerada ou com saldo baixo agora.'}>
          <button type="button" className={cn(primary, 'hidden md:block')} disabled={busy || !selected.length} onClick={requestSelected}>
            Pedir Pix de {selected.length} · {formatBRL(selected.reduce((s, a) => s + parseMoney(amountOf(a)), 0))}
          </button>
        </Head>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {([
            ['precisam', `Precisam de Pix · ${needs}`],
            ['zeradas', `Zeradas · ${zeradas.length}`],
            ['baixo', `Saldo baixo · ${baixas.length}`],
            ['todas', `Todas · ${accounts.length}${sentToday.length ? ` (${sentToday.length} enviadas hoje)` : ''}`],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" className={chip(curView === id)} onClick={() => setView(id)}>
              {id === 'zeradas' && zeradas.length > 0 && <span className="uc-lamp uc-lamp-blink text-[#FF3B47]" />}
              {id === 'baixo' && baixas.length > 0 && <span className="uc-lamp uc-lamp-soft text-[#FBBF24]" />}
              {label}
            </button>
          ))}
          <span className="mx-1 hidden h-5 w-px bg-[#2A2A2E] sm:block" />
          {zeradas.some(selectable) && <button type="button" className={ghost} disabled={busy} onClick={() => pickAll(zeradas, true)}>Marcar zeradas</button>}
          {baixas.some(selectable) && <button type="button" className={ghost} disabled={busy} onClick={() => pickAll(baixas, true)}>Marcar saldo baixo</button>}
          {selected.length > 0 && <button type="button" className={ghost} disabled={busy} onClick={() => setPicked({})}>Limpar ({selected.length})</button>}
        </div>
        {shown.length === 0 && <p className="mt-3 text-[13px] text-[#8E8A86]">Nenhuma conta neste filtro.</p>}
        {stale && <p className="mt-3 rounded-[8px] border border-[#FBBF24]/40 bg-[#FBBF24]/10 p-3 text-[13px] text-[#FCD34D]">Alguns saldos foram lidos há mais de 3 horas ({when(oldest!)}). Clique em Sincronizar no topo antes de pedir.</p>}

        {/* Celular: cartões */}
        <ul className="m-0 mt-3 list-none space-y-2 p-0 md:hidden">
          {shown.map((a) => {
            const locked = Boolean(a.problem) || Boolean(a.sentToday) || busyAccounts.has(a.id)
            return (
              <li key={a.id} className={cn('rounded-[14px] border bg-[#0B0B0C] p-3', isPicked(a) ? 'border-[#D7141F]/60' : a.suggestion.level === 'zerada' ? 'border-[#FF3B47]/35' : 'border-[#222225]')}>
                <div className="flex items-start gap-3">
                  <input type="checkbox" className={cn(check, 'mt-0.5')} aria-label={`Pedir Pix de ${a.clientName ?? a.name}`} disabled={locked} checked={isPicked(a)} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.checked })} />
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-[14px] text-[#F7F5F1]">{a.clientName ?? a.name}</b>
                    {a.sentToday && <SentTag at={a.sentToday} />}
                    <span className="block truncate text-[11px] text-[#8E8A86]">{a.name} · {a.externalId}</span>
                  </div>
                  <DaysBadge a={a} />
                </div>
                {a.problem ? (
                  <p className="mt-2 text-[12px] text-[#FF8A90]">{a.problem}. <Link href={`/a/${ws}/relatorios`} className="underline">Corrigir</Link></p>
                ) : (
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="flex-1 text-[12px] text-[#AFAAA3]">{a.prepaid ? `Saldo ${formatBRL(a.balance)}` : 'Pós-paga'}{a.sentToday ? ' · já abastecida hoje' : busyAccounts.has(a.id) ? ' · pedido aberto' : ''}</span>
                    <input inputMode="decimal" aria-label={`Valor de ${a.clientName ?? a.name}`} className={cn(input, 'w-24 text-right')} disabled={locked} value={amountOf(a)} onChange={(e) => setAmounts({ ...amounts, [a.id]: e.target.value })} />
                    <button type="button" className={ghost} onClick={() => setRule(a)}>Regra</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>

        {/* Computador: tabela */}
        <div className="mt-3 hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1020px] border-collapse text-left text-[13px]">
            <thead>
              <tr className={cn(mono, 'border-b border-[#222225] text-[#8E8A86]')}>
                <th className="px-3 py-2.5 font-normal">
                  <input type="checkbox" className={check} aria-label="Marcar todas desta lista" disabled={!shownPickable.length} checked={allShownPicked} onChange={(e) => pickAll(shown, e.target.checked)} />
                </th>
                {['Cliente e conta', 'Grupo', 'Saldo', 'Situação', 'Valor', 'Regra', ''].map((h, i) => (
                  <th key={i} className="px-3 py-2.5 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const locked = Boolean(a.problem) || Boolean(a.sentToday) || busyAccounts.has(a.id)
                return (
                  <tr key={a.id} className={cn('border-b border-[#1A1A1D] last:border-0', isPicked(a) && 'bg-[#D7141F]/[0.04]', a.sentToday && 'opacity-60')}>
                    <td className="px-3 py-2.5"><input type="checkbox" className={check} aria-label={`Pedir Pix de ${a.clientName ?? a.name}`} disabled={locked} checked={isPicked(a)} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.checked })} /></td>
                    <td className="px-3 py-2.5"><b className="flex flex-wrap items-center gap-2 text-[#F7F5F1]">{a.clientName ?? a.name}{a.sentToday && <SentTag at={a.sentToday} />}</b><span className="text-[11px] text-[#8E8A86]">{a.name} · {a.externalId}</span></td>
                    <td className="px-3 py-2.5">{a.problem ? <span className="text-[#FF8A90]">{a.problem}. <Link href={`/a/${ws}/relatorios`} className="underline">Corrigir</Link></span> : a.groupName}</td>
                    <td className={cn('px-3 py-2.5 tabular-nums', a.suggestion.level === 'zerada' && 'font-bold text-[#FF8A90]')}>{a.prepaid ? formatBRL(a.balance) : 'Pós-paga'}</td>
                    <td className="px-3 py-2.5"><DaysBadge a={a} /></td>
                    <td className="px-3 py-2.5"><input inputMode="decimal" aria-label={`Valor de ${a.clientName ?? a.name}`} className={cn(input, 'w-24')} disabled={locked} value={amountOf(a)} onChange={(e) => setAmounts({ ...amounts, [a.id]: e.target.value })} /></td>
                    <td className="px-3 py-2.5 text-[12px] text-[#AFAAA3]">{a.sentToday ? 'Já abastecida hoje' : busyAccounts.has(a.id) ? 'Pedido aberto' : ruleText(a.rule)}</td>
                    <td className="px-3 py-2.5 text-right"><button type="button" className={ghost} onClick={() => setRule(a)}>Editar</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <details className={cn(box, 'group mt-4 p-4')}>
        <summary className="cursor-pointer list-none text-[15px] font-bold text-[#F7F5F1]">Mensagem e teste <span className="text-[#6F6B66] group-open:hidden">▸</span><span className="hidden text-[#6F6B66] group-open:inline">▾</span></summary>
        <label className="mt-3 block text-[12px] text-[#AFAAA3]">
          Mensagem ({'{saudacao}'} vira Bom dia, Boa tarde ou Boa noite)
          <textarea value={cfg.message} maxLength={1000} onChange={(e) => setCfg({ ...cfg, message: e.target.value })} className="mt-1 block min-h-[70px] w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] p-2.5 text-[13px] text-[#ECE9E3]" />
        </label>
        <p className="mt-1 text-[12px] text-[#8E8A86]" suppressHydrationWarning>Agora sairia: {pixMessage(cfg.message)}</p>
        <label className="mt-3 block text-[12px] text-[#AFAAA3]">
          Grupo de teste (só aparecem grupos que não são de clientes)
          <select value={cfg.testGroupJid ?? ''} onChange={(e) => setCfg({ ...cfg, testGroupJid: e.target.value || null })} className={cn(input, 'mt-1 block w-full max-w-[420px]')}>
            <option value="">Escolha o grupo</option>
            {testGroups.map((g) => <option key={g.jid} value={g.jid}>{g.name || g.jid}</option>)}
          </select>
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={busy} onClick={() => run('Salvando a mensagem', () => saveConfigAction(ws, cfg), () => 'Salvo.')}>Salvar</button>
          <button type="button" className={ghost} disabled={busy || !config.testGroupJid} onClick={() => run('Enviando teste no grupo', () => sendTestAction(ws), (r) => (r.ok ? `Teste enviado para o grupo ${r.group}.` : undefined))}>Enviar teste (QR falso)</button>
        </div>
      </details>

      <details className={cn(box, 'group mt-4 p-4')}>
        <summary className="cursor-pointer list-none text-[15px] font-bold text-[#F7F5F1]">Histórico ({history.length}) <span className="text-[#6F6B66] group-open:hidden">▸</span><span className="hidden text-[#6F6B66] group-open:inline">▾</span></summary>
        {history.length === 0 ? <p className="mt-2 text-[13px] text-[#8E8A86]">Nada enviado ainda.</p> : <List items={history} now={now} right={(t) => <span className={t.status === 'enviado' ? 'text-[12px] text-[#34D399]' : 'text-[12px] text-[#8E8A86]'}>{t.status === 'enviado' ? `Enviado ${when(t.sentAt)}` : 'Cancelado'}</span>} />}
      </details>

      {/* Barra de status: sempre mostra o que está acontecendo (e o botão principal no celular). */}
      <div className="sticky bottom-0 z-30 -mx-3 mt-6 border-t border-[#222225] bg-[#0B0B0C]/95 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:-mx-6 sm:px-6 md:-mx-[30px] md:px-[30px]">
        <Activity job={job} status={status} note={note} />
        {mobileCta && (
          <button type="button" className={cn(primary, 'mt-2.5 w-full md:hidden')} disabled={busy} onClick={mobileCta.go}>
            {mobileCta.text}
          </button>
        )}
      </div>

      {rule && <RuleModal acc={rule} busy={busy} onClose={() => setRule(null)} onSave={async (r) => { if (await run('Salvando a regra', () => saveRuleAction(ws, { accountId: rule.id, ...r }), () => 'Regra salva.')) setRule(null) }} />}
      {paste && <PasteModal start={paste} busy={busy} error={modalError} onClose={() => setPaste(null)} onSave={async (v) => { if (await run('Conferindo e guardando o Pix', () => pastePixAction(ws, v), (r) => (r.ok ? `Pix guardado para ${r.clientName}. Confira antes de enviar.` : undefined))) setPaste(null) }} />}
      {gen && <GenModal key={`${gen.id}-${gen.amount}`} t={gen} busy={busy} error={modalError} onClose={() => setGenId(null)} onSave={async (code) => { if (await run('Conferindo e guardando o Pix', () => pastePixAction(ws, { accountId: gen.externalId, amount: gen.amount, code }), (r) => (r.ok ? `Pix de ${r.clientName} guardado. Agora é só conferir e enviar.` : undefined))) setGenId(null) }} />}
      {cancelList && (
        <Modal title={`Cancelar ${cancelList.length} ${pl(cancelList.length, 'pedido')}?`} description="Os pedidos saem da fila e a extensão para de gerar o Pix deles. Se a Meta já criou algum Pix, ele vence sozinho sem ser pago." onClose={() => !busy && setCancelList(null)}>
          <ul className="m-0 max-h-[40vh] list-none space-y-1.5 overflow-y-auto p-0">
            {cancelList.map((t) => (
              <li key={t.id} className="flex justify-between gap-3 rounded-full border border-[#2A2A2E] px-3.5 py-2 text-[13px]"><span className="truncate text-[#F7F5F1]">{t.clientName}</span><b className="tabular-nums">{formatBRL(t.amount)}</b></li>
            ))}
          </ul>
          {job && <div className="mt-3"><Activity job={job} status={status} note={null} /></div>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className={ghost} disabled={busy} onClick={() => setCancelList(null)}>Voltar</button>
            <button type="button" className={cn(primary, 'bg-none bg-[#3A1114] text-[#FFB3B8] shadow-none hover:bg-[#5A161B]')} disabled={busy} onClick={() => cancelMany(cancelList)}>Cancelar {cancelList.length}</button>
          </div>
        </Modal>
      )}
      {confirm && (
        <Modal title="Conferir antes de enviar" description="Cada Pix vai para o grupo mostrado. Depois de enviado, não dá para desfazer." onClose={() => !busy && setConfirm(null)} width="max-w-2xl">
          <ul className="m-0 max-h-[50vh] list-none space-y-2 overflow-y-auto p-0">
            {confirm.map((t) => (
              <li key={t.id} className="rounded-[14px] border border-[#2A2A2E] p-3 text-[13px]">
                <div className="flex justify-between gap-3"><b className="text-[#F7F5F1]">{t.clientName}</b><b className="tabular-nums">{formatBRL(t.amount)}</b></div>
                <p className="mt-1 text-[12px] text-[#AFAAA3]">Conta {t.accountName} · {t.externalId}</p>
                <p className="text-[12px] text-[#6EE7B7]">Vai para o grupo: {t.groupName}</p>
              </li>
            ))}
          </ul>
          {job && <div className="mt-3"><Activity job={job} status={status} note={null} /></div>}
          <button type="button" className={cn(primary, 'mt-4 w-full')} disabled={busy} onClick={() => approve(confirm)}>
            OK, enviar {confirm.length} Pix · {formatBRL(total(confirm))}
          </button>
        </Modal>
      )}
    </div>
  )
}

const ruleText = (r: PixRule) =>
  r.dailyEnabled ? `${daysText(r.days)} · ${formatBRL(r.dailyAmount ?? r.fixedAmount ?? 0)}` : !r.active ? 'Desligada' : r.fixedAmount ? `Fixo ${formatBRL(r.fixedAmount)}` : `Completa ${r.targetDays} dias`

/** Tag de conta que já recebeu Pix hoje (só um por conta por dia; o servidor também bloqueia). */
function SentTag({ at, warn = false }: { at: string; warn?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em]', warn ? 'border-[#FBBF24]/50 bg-[#FBBF24]/10 text-[#FCD34D]' : 'border-[#34D399]/45 bg-[#34D399]/10 text-[#6EE7B7]')} title="Só um abastecimento por conta por dia">
      ✓ {warn ? `Já enviado hoje ${at}` : `Enviado hoje ${at}`}
    </span>
  )
}

function DaysBadge({ a }: { a: PixAccount }) {
  const { level, daysLeft: d } = a.suggestion
  const pill = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-bold tabular-nums'
  if (level === 'zerada') return <span className={cn(pill, 'border-[#FF3B47]/60 bg-[#FF3B47]/12 text-[#FF8A90]')}><span className="uc-lamp uc-lamp-blink text-[#FF3B47]" />Zerada</span>
  if (level === 'pos') return <span className={cn(pill, 'border-[#2A2A2E] text-[#AFAAA3]')}>Pós-paga</span>
  if (d === null) return <span className={cn(pill, 'border-[#2A2A2E] text-[#8E8A86]')}>Sem gasto</span>
  if (level === 'baixo') return <span className={cn(pill, 'border-[#FBBF24]/50 bg-[#FBBF24]/10 text-[#FCD34D]')}><span className="uc-lamp uc-lamp-soft text-[#FBBF24]" />{d < 1 ? 'Acaba hoje' : `${Math.floor(d)} ${pl(Math.floor(d), 'dia')}`}</span>
  return <span className={cn(pill, 'border-[#34D399]/30 text-[#6EE7B7]')}>{`${Math.floor(d)} ${pl(Math.floor(d), 'dia')}`}</span>
}

function InstallExtension({ seenBefore }: { seenBefore: boolean }) {
  return (
    <details className="mt-3 rounded-[8px] border border-[#222225] bg-[#111113] px-4 py-3 text-[13px] text-[#CFCBC4]" open={!seenBefore}>
      <summary className="cursor-pointer select-none font-semibold text-[#F7F5F1]">
        {seenBefore ? 'Extensão parada — abra o Chrome do computador com o Facebook logado' : 'Instalar a extensão do Abastecimento PIX (uma vez, no seu Chrome)'}
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[#AFAAA3]">
        <li>
          <a href="/extensoes/undercut-pix.zip" download className="font-semibold text-[#FF8A90] underline">Baixe a extensão</a> e descompacte a pasta.
        </li>
        <li>No Chrome, abra <span className="font-mono">chrome://extensions</span>, ligue o Modo do desenvolvedor e clique em Carregar sem compactação → escolha a pasta.</li>
        <li>Clique no ícone da extensão e entre com o seu e-mail e senha do Undercut.</li>
        <li>Deixe o Chrome aberto com o seu Facebook logado. Os pedidos daqui viram Pix sozinhos — nada aparece na tela do Facebook, e nada é enviado sem o seu OK.</li>
      </ol>
    </details>
  )
}

function Tile({ label, value, sub, lamp, href }: { label: string; value: string; sub: string; lamp: 'ok' | 'risk' | 'off'; href?: string }) {
  const body = (
    <>
      <span className="flex items-center justify-between">
        <span className={cn(mono, 'text-[#8E8A86]')}>{label}</span>
        <span className={cn('uc-lamp', lamp === 'ok' ? 'uc-lamp-soft text-[#34D399]' : lamp === 'risk' ? 'uc-lamp-blink text-[#FF3B47]' : 'text-[#3A3A3F]')} />
      </span>
      <b className="mt-1 block text-[18px] leading-tight text-[#F7F5F1] md:text-[22px]">{value}</b>
      <span className="block truncate text-[11px] text-[#8E8A86]">{sub}</span>
    </>
  )
  const cls = 'block rounded-[16px] border border-[#222225] bg-[#0F0F11] px-3.5 py-3 no-underline'
  return href ? <Link href={href} className={cn(cls, 'hover:border-[#D7141F]/60')}>{body}</Link> : <div className={cls}>{body}</div>
}

function Head({ n, title, count, sub, children }: { n: number; title: string; count: number; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#D7141F]/15 font-mono text-[12px] font-bold leading-none text-[#FF8A90] ring-1 ring-[#D7141F]/60">{n}</span>
        <div>
          <h2 className="text-[15px] font-bold text-[#F7F5F1] md:text-[16px]">{title} <span className="text-[#8E8A86]">({count})</span></h2>
          {sub && <p className="text-[12px] text-[#8E8A86]">{sub}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}

/** Barra de progresso com porcentagem. Ação única sobe sozinha até ~90% e fecha em 100% ao terminar. */
function Activity({ job, status, note }: { job: Job | null; status: { label: string; pct: number | null; detail?: string; tone: Insight['tone'] }; note: { text: string; bad: boolean } | null }) {
  const [t, setT] = useState(0)
  useEffect(() => {
    if (!job) return
    const id = window.setInterval(() => setT(Date.now()), 150)
    return () => window.clearInterval(id)
  }, [job])
  let pct = status.pct
  if (job) {
    const step = 1 / job.total
    const ramp = job.done >= job.total ? 0 : step * 0.9 * (1 - Math.exp(-(Math.max(t, job.started) - job.started) / 1800))
    pct = Math.min(100, Math.round((job.done / job.total + ramp) * 100))
  }
  const color = status.tone === 'danger' ? '#FF3B47' : status.tone === 'warn' ? '#FBBF24' : status.tone === 'ok' ? '#34D399' : '#D7141F'
  return (
    <div role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className={cn('uc-lamp', job || status.pct === null ? 'uc-lamp-blink' : 'uc-lamp-soft')} style={{ color }} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#F7F5F1]">{status.label}{job ? '…' : ''}</span>
        <span className="font-mono text-[13px] font-bold tabular-nums" style={{ color }}>{pct === null ? '···' : `${pct}%`}</span>
      </div>
      <div className={cn('mt-2 h-[5px] overflow-hidden rounded-full bg-[#1A1A1D]', pct === null && 'uc-progress-indet')}>
        {pct !== null && <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${pct}%`, background: color, boxShadow: `0 0 10px ${color}` }} />}
      </div>
      {note ? <p className={cn('mt-1.5 text-[12px]', note.bad ? 'text-[#FF8A90]' : 'text-[#6EE7B7]')}>{note.text}</p> : status.detail ? <p className="mt-1.5 truncate text-[12px] text-[#8E8A86]">{status.detail}</p> : null}
    </div>
  )
}

/** Onde o pedido está agora: Pedido → Meta gera → Conferir → Enviado (com a mensagem real da extensão/envio). */
function Stage({ t, extOn }: { t: TopupView; extOn: boolean }) {
  const step = t.status === 'aguardando_pix' ? 1 : t.status === 'recebido' ? 2 : t.status === 'agendado' || t.status === 'enviando' ? 3 : t.status === 'enviado' ? 4 : 2
  const st =
    t.status === 'aguardando_pix'
      ? t.error ? { text: 'Precisa de atenção', c: '#FF8A90', blink: true } : extOn ? { text: 'Gerando na Meta…', c: '#60A5FA', blink: true } : { text: 'Esperando a extensão', c: '#FCD34D', blink: true }
      : t.status === 'recebido' ? { text: 'Pix recebido · confira', c: '#34D399', blink: false }
        : t.status === 'agendado' ? { text: 'Na fila do WhatsApp', c: '#FCD34D', blink: true }
          : t.status === 'enviando' ? { text: 'Enviando…', c: '#60A5FA', blink: true }
            : t.status === 'falhou' ? { text: 'Não enviado', c: '#FF8A90', blink: false }
              : { text: t.status === 'enviado' ? 'Enviado' : 'Cancelado', c: '#8E8A86', blink: false }
  return (
    <span className="flex min-w-[150px] flex-col gap-1.5">
      <span className="inline-flex items-center gap-2 text-[12px] font-semibold" style={{ color: st.c }}>
        <span className={cn('uc-lamp', st.blink ? 'uc-lamp-blink' : 'uc-lamp-soft')} style={{ color: st.c }} />
        {st.text}
      </span>
      <span className="flex items-center gap-1" aria-hidden>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={cn('h-[4px] w-7 rounded-full', n < step ? 'bg-[#34D399]/70' : n === step ? (st.blink ? 'uc-progress-indet bg-[#1A1A1D]' : '') : 'bg-[#1F1F23]')} style={n === step && !st.blink ? { background: st.c } : undefined} />
        ))}
      </span>
    </span>
  )
}

function List({ items, now, left, right, amount, extOn = false, sentOf }: { items: TopupView[]; now: number; left?: (t: TopupView) => React.ReactNode; right: (t: TopupView) => React.ReactNode; amount?: (t: TopupView) => React.ReactNode; extOn?: boolean; sentOf?: Map<string, string> }) {
  return (
    <ul className="m-0 mt-3 list-none space-y-2 p-0">
      {items.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border border-[#222225] bg-[#0B0B0C] px-3.5 py-3 text-[13px] transition-colors hover:border-[#2F2F33]">
          {left?.(t)}
          <span className="min-w-[160px] flex-1"><b className="flex flex-wrap items-center gap-2 text-[#F7F5F1]">{t.clientName}{sentOf?.get(t.accountId) && <SentTag at={sentOf.get(t.accountId)!} warn />}</b><span className="text-[11px] text-[#8E8A86]">{t.accountName} · {t.externalId}</span></span>
          <span className="min-w-[160px] flex-1 text-[12px] text-[#AFAAA3]">Grupo: {t.groupName}<span className="block text-[11px] text-[#8E8A86]">{ORIGIN[t.origin]}{t.status === 'aguardando_pix' ? ` · pedido ${ago(t.createdAt, now)}` : ''}{t.codeEnd ? ` · código …${t.codeEnd}` : ''}{t.via === 'colado' ? ' · colado à mão' : ''}{t.expiresAt ? ` · vence ${when(t.expiresAt)}` : ''}</span></span>
          {['aguardando_pix', 'recebido', 'agendado', 'enviando', 'falhou'].includes(t.status) && <Stage t={t} extOn={extOn} />}
          {amount ? amount(t) : <b className="tabular-nums text-[#F7F5F1]">{formatBRL(t.amount)}</b>}
          {right(t)}
          {t.error && <span role="alert" className="w-full rounded-full border border-[#FF5A64]/25 bg-[#FF5A64]/[0.06] px-3 py-1.5 text-[12px] text-[#FF8A90]">{t.error}</span>}
        </li>
      ))}
    </ul>
  )
}

function AmountEdit({ value, disabled, onSave }: { value: number; disabled: boolean; onSave: (v: number) => void }) {
  const [v, setV] = useState(showMoney(value))
  const n = parseMoney(v)
  return (
    <span className="flex items-center gap-2">
      <input inputMode="decimal" aria-label="Valor do pedido" className={cn(input, 'w-24')} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} />
      {n >= 1 && n !== value && <button type="button" className={ghost} disabled={disabled} onClick={() => onSave(n)}>Salvar</button>}
    </span>
  )
}

function RuleModal({ acc, busy, onClose, onSave }: { acc: PixAccount; busy: boolean; onClose: () => void; onSave: (r: PixRule) => void }) {
  const [r, setR] = useState({ ...acc.rule, fixed: acc.rule.fixedAmount ? showMoney(acc.rule.fixedAmount) : '', daily: acc.rule.dailyAmount ? showMoney(acc.rule.dailyAmount) : '', picks: acc.rule.days ?? [0, 1, 2, 3, 4, 5, 6] })
  const row = 'flex items-center justify-between gap-3 py-1.5 text-[13px]'
  return (
    <Modal title={`Regra · ${acc.clientName ?? acc.name}`} description={`Conta ${acc.externalId}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ active: r.active, fixedAmount: r.fixed.trim() ? parseMoney(r.fixed) : null, targetDays: r.targetDays, lowDays: r.lowDays, dailyEnabled: r.dailyEnabled, dailyAmount: r.daily.trim() ? parseMoney(r.daily) : null, days: r.picks.length ? r.picks : null })
        }}
      >
        <label className={row}>Avisar quando o saldo baixar<input type="checkbox" checked={r.active} onChange={(e) => setR({ ...r, active: e.target.checked })} /></label>
        <label className={row}>Avisar com quantos dias de saldo<input type="number" min={0} max={30} className={cn(input, 'w-20')} value={r.lowDays} onChange={(e) => setR({ ...r, lowDays: Number(e.target.value) })} /></label>
        <label className={row}>Completar quantos dias de gasto<input type="number" min={1} max={60} className={cn(input, 'w-20')} value={r.targetDays} onChange={(e) => setR({ ...r, targetDays: Number(e.target.value) })} /></label>
        <label className={row}>Valor fixo em R$ (vazio = calcular)<input inputMode="decimal" className={cn(input, 'w-24')} value={r.fixed} onChange={(e) => setR({ ...r, fixed: e.target.value })} /></label>
        <label className={row}>Pedir sozinho em dias da semana<input type="checkbox" checked={r.dailyEnabled} onChange={(e) => setR({ ...r, dailyEnabled: e.target.checked })} /></label>
        {r.dailyEnabled && (
          <>
            <fieldset className="py-1.5">
              <legend className="text-[13px]">Dias do pedido (a partir das {AUTO_HOUR}h)</legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {WEEKDAYS.map((d, i) => {
                  const on = r.picks.includes(i)
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setR({ ...r, picks: on ? r.picks.filter((x) => x !== i) : [...r.picks, i].sort((x, y) => x - y) })}
                      className={cn('min-h-[36px] min-w-[44px] rounded-[8px] border px-2 text-[12px] font-bold', on ? 'border-[#D7141F] bg-[#D7141F]/15 text-[#F7F5F1]' : 'border-[#2A2A2E] text-[#AFAAA3]')}
                    >
                      {d}
                    </button>
                  )
                })}
              </div>
            </fieldset>
            <label className={row}>Valor de cada pedido em R$ (vazio = valor fixo)<input inputMode="decimal" required={!r.fixed.trim()} className={cn(input, 'w-24')} value={r.daily} onChange={(e) => setR({ ...r, daily: e.target.value })} /></label>
            <p className="text-[12px] text-[#AFAAA3]">Nesses dias o pedido aparece sozinho, a extensão gera o Pix e ele fica esperando o seu OK. Depois do OK, sai no grupo do cliente pelo WhatsApp.</p>
            {!r.picks.length && <p role="alert" className="text-[12px] text-[#FF8A90]">Marque pelo menos um dia.</p>}
          </>
        )}
        <button type="submit" className={cn(primary, 'mt-3 w-full')} disabled={busy || (r.dailyEnabled && !r.picks.length)}>Salvar regra</button>
      </form>
    </Modal>
  )
}

function ModalError({ text }: { text: string | null }) {
  return text ? <p role="alert" className="mt-2 rounded-[8px] border border-[#D7141F]/50 bg-[#D7141F]/10 p-2.5 text-[12px] text-[#FFB199]">{text}</p> : null
}

/** Lê o código copiado (o navegador pede permissão). Sem permissão, a pessoa cola no campo. */
async function readClipboard(): Promise<string | null> {
  try {
    return (await navigator.clipboard.readText()).trim() || null
  } catch {
    return null
  }
}

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <div>
      <button
        type="button"
        className={cn(ghost, 'w-full')}
        onClick={async () => {
          const c = await readClipboard()
          if (c) {
            onChange(c)
            setMsg(null)
          } else setMsg('Não consegui ler. Toque e segure no campo abaixo e escolha Colar.')
        }}
      >
        Colar o código copiado
      </button>
      {msg && <p className="mt-1 text-[11px] text-[#FCD34D]">{msg}</p>}
      <textarea required aria-label="Código Pix" placeholder="00020101…" className="mt-2 block min-h-[90px] w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] p-2.5 font-mono text-[11px] text-[#ECE9E3]" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

function PasteModal({ start, busy, error, onClose, onSave }: { start: { accountId: string; amount: string }; busy: boolean; error: string | null; onClose: () => void; onSave: (v: { accountId: string; amount: number; code: string }) => void }) {
  const [v, setV] = useState({ ...start, code: '' })
  return (
    <Modal title="Colar um Pix" description="O número da conta define o cliente. Copie o número que aparece na tela do Pix, na Meta." onClose={onClose}>
      <form
        className="space-y-3 text-[12px] text-[#AFAAA3]"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ accountId: v.accountId.trim(), amount: parseMoney(v.amount), code: v.code })
        }}
      >
        <label className="block">Número da conta de anúncio<input required inputMode="numeric" className={cn(input, 'mt-1 block w-full')} value={v.accountId} onChange={(e) => setV({ ...v, accountId: e.target.value })} /></label>
        <label className="block">Valor em R$<input required inputMode="decimal" className={cn(input, 'mt-1 block w-full')} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></label>
        <CodeField value={v.code} onChange={(code) => setV({ ...v, code })} />
        <ModalError text={error} />
        <button type="submit" className={cn(primary, 'w-full')} disabled={busy}>Guardar para conferência</button>
      </form>
    </Modal>
  )
}

/** Sem computador: gera na Meta pelo celular e cola aqui. Conta e valor vêm do pedido (não dá para trocar). */
function GenModal({ t, busy, error, onClose, onSave }: { t: TopupView; busy: boolean; error: string | null; onClose: () => void; onSave: (code: string) => void }) {
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const stepCls = 'grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#D7141F] text-[11px] font-bold text-white'
  return (
    <Modal title={`Gerar pelo celular · ${t.clientName}`} description={`Conta ${t.externalId} · ${formatBRL(t.amount)}`} onClose={onClose}>
      <ol className="m-0 list-none space-y-4 p-0 text-[13px] text-[#D8D4CD]">
        <li className="flex gap-3">
          <span className={stepCls}>1</span>
          <div className="flex-1">
            <a href={metaBillingUrl(t.externalId)} target="_blank" rel="noopener noreferrer" className={cn(primary, 'flex w-full items-center justify-center no-underline')}>Abrir a cobrança desta conta na Meta</a>
            <button type="button" className="mt-1.5 text-[11px] text-[#8E8A86] underline" onClick={async () => { try { await navigator.clipboard.writeText(t.externalId); setCopied(true) } catch { /* sem permissão */ } }}>
              {copied ? 'Número da conta copiado' : `Copiar o número da conta (${t.externalId})`}
            </button>
          </div>
        </li>
        <li className="flex gap-3">
          <span className={stepCls}>2</span>
          <p className="m-0 flex-1">Na Meta: <b>Adicionar saldo</b> → <b>Outra</b> → valor <b>{formatBRL(t.amount)}</b> → <b>PIX</b> → <b>Avançar</b> → <b>Copiar código</b>. Confira se a conta mostrada é a <b>{t.externalId}</b>. Nunca escolha cartão ou boleto.</p>
        </li>
        <li className="flex gap-3">
          <span className={stepCls}>3</span>
          <form
            className="flex-1"
            onSubmit={(e) => {
              e.preventDefault()
              onSave(code)
            }}
          >
            <CodeField value={code} onChange={setCode} />
            <ModalError text={error} />
            <button type="submit" className={cn(primary, 'mt-3 w-full')} disabled={busy || code.trim().length < 50}>Guardar Pix de {formatBRL(t.amount)}</button>
            <p className="mt-2 text-[11px] text-[#8E8A86]">O sistema confere o código (recebedor Meta/EBANX/dLocal e valor). Depois é só conferir e enviar — nada sai sem o seu OK.</p>
          </form>
        </li>
      </ol>
    </Modal>
  )
}
