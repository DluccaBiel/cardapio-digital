'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  approvePixAction,
  cancelPixAction,
  pastePixAction,
  pixTickAction,
  requestPixAction,
  retryPixAction,
  saveConfigAction,
  saveRuleAction,
  sendTestAction,
  setAmountAction,
} from '@/app/a/[ws]/abastecimento-pix/actions'
import { cn, Modal, Toast } from '@/components/hub/ui'
import { formatBRL } from '@/lib/format'
import { pixMessage, type PixRule } from '@/lib/pix/rules'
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
}

const box = 'rounded-[10px] border border-[#222225] bg-[#111113]'
const input = 'h-9 rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] px-2.5 text-[13px] text-[#ECE9E3] outline-none focus:border-[#D7141F] disabled:opacity-50'
const ghost = 'h-9 rounded-[6px] border border-[#2A2A2E] bg-transparent px-3 text-[12px] font-semibold text-[#ECE9E3] hover:border-[#D7141F] disabled:opacity-40'
const primary = 'h-10 rounded-[6px] border-0 bg-[#D7141F] px-4 text-[13px] font-bold text-white hover:bg-[#B5121B] disabled:opacity-40'
const ORIGIN: Record<string, string> = { saldo: 'Saldo baixo', diario: 'Diário', manual: 'Gerado na Meta' }
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
const parseMoney = (s: string): number => Number(s.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
const showMoney = (n: number) => n.toFixed(2).replace('.', ',')

export function PixScreen({ ws, error, accounts, open, history, config, testGroups }: {
  ws: string
  error: string | null
  accounts: PixAccount[]
  open: TopupView[]
  history: TopupView[]
  config: { message: string; testGroupJid: string | null }
  testGroups: { jid: string; name: string }[]
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [ok, setOk] = useState<Record<string, boolean>>({})
  const [rule, setRule] = useState<PixAccount | null>(null)
  const [paste, setPaste] = useState(false)
  const [confirm, setConfirm] = useState<TopupView[] | null>(null)
  const [cfg, setCfg] = useState(config)
  const flash = (m: string) => {
    setToast(m)
    window.setTimeout(() => setToast(null), 6000)
  }
  async function run<T extends { ok: boolean; error?: string }>(fn: () => Promise<T>, done: (r: T) => string | void) {
    setBusy(true)
    try {
      const r = await fn()
      const m = r.ok ? done(r) : r.error ?? 'Não consegui concluir.'
      if (m) flash(m)
      router.refresh()
      return r.ok
    } catch {
      flash('Sem resposta do servidor. Atualize a página antes de tentar de novo.')
      return false
    } finally {
      setBusy(false)
    }
  }

  const waiting = open.filter((t) => t.status === 'aguardando_pix')
  const ready = open.filter((t) => t.status === 'recebido')
  const sending = open.filter((t) => t.status === 'agendado' || t.status === 'enviando')
  const failed = open.filter((t) => t.status === 'falhou')
  const busyAccounts = useMemo(() => new Set(open.filter((t) => t.status !== 'falhou').map((t) => t.accountId)), [open])

  // Enquanto houver envio aprovado, a tela aberta faz o trabalho; senão só procura Pix novos.
  const hasSending = sending.length > 0
  useEffect(() => {
    let alive = true
    const tick = async () => {
      if (hasSending) {
        const r = await pixTickAction(ws).catch(() => null)
        if (alive && r?.ok && !r.connected) flash('O WhatsApp não está conectado. Conecte em Relatórios.')
      }
      if (alive && !document.hidden) router.refresh()
    }
    if (hasSending) void tick()
    const id = window.setInterval(tick, hasSending ? 15_000 : 20_000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSending, ws])

  const amountOf = (a: PixAccount) => amounts[a.id] ?? (a.suggestion.amount > 0 ? showMoney(a.suggestion.amount) : '')
  const selected = accounts.filter((a) => (picked[a.id] ?? a.suggestion.due) && !a.problem && !busyAccounts.has(a.id) && parseMoney(amountOf(a)) >= 1)
  const toSend = ready.filter((t) => ok[t.id] ?? true)
  const total = (l: { amount: number }[]) => l.reduce((s, x) => s + x.amount, 0)
  const oldest = accounts.map((a) => a.syncedAt).filter(Boolean).sort()[0] as string | undefined
  const stale = oldest ? Date.now() - Date.parse(oldest) > 3 * 3_600_000 : false

  return (
    <div className="mx-auto w-full max-w-[1500px] px-4 pb-14 pt-6 sm:px-6 md:px-[30px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="uc-title text-[32px] text-[#F7F5F1] md:text-[40px]">Abastecimento PIX</h1>
          <p className="mt-1 text-[13px] text-[#8E8A86]">Nada é enviado sem o seu OK. Antes de enviar, o sistema confere conta, cliente, grupo, valor e validade.</p>
        </div>
        <button type="button" className={ghost} onClick={() => setPaste(true)}>Colar um Pix</button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-[8px] border border-[#D7141F]/40 bg-[#D7141F]/10 p-3 text-[13px] text-[#FFB199]">{error}</p>}

      <section className={cn(box, 'mt-5 p-4', ready.length > 0 && 'border-[#34D399]/50')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[16px] font-bold text-[#F7F5F1]">1. Prontos para enviar ({ready.length})</h2>
          <button type="button" className={primary} disabled={busy || !toSend.length} onClick={() => setConfirm(toSend)}>
            Conferir e enviar {toSend.length} · {formatBRL(total(toSend))}
          </button>
        </div>
        {ready.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#8E8A86]">Os Pix gerados na Meta aparecem aqui para você conferir.</p>
        ) : (
          <List
            items={ready}
            left={(t) => <input type="checkbox" aria-label={`Enviar ${t.clientName}`} checked={ok[t.id] ?? true} onChange={(e) => setOk({ ...ok, [t.id]: e.target.checked })} />}
            right={(t) => <button type="button" className={ghost} disabled={busy} onClick={() => run(() => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>}
          />
        )}
        {sending.length > 0 && (
          <div className="mt-4 border-t border-[#222225] pt-3">
            <p className="text-[13px] font-bold text-[#FCD34D]">Enviando {sending.length}. Deixe esta tela aberta: sai um a cada 20 segundos.</p>
            <List items={sending} right={(t) => (t.status === 'agendado' ? <button type="button" className={ghost} disabled={busy} onClick={() => run(() => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button> : <span className="text-[12px] text-[#FCD34D]">Enviando…</span>)} />
          </div>
        )}
        {failed.length > 0 && (
          <div className="mt-4 border-t border-[#222225] pt-3">
            <p className="text-[13px] font-bold text-[#FF8A90]">Não enviados ({failed.length})</p>
            <List
              items={failed}
              right={(t) => (
                <span className="flex gap-2">
                  <button type="button" className={ghost} disabled={busy} onClick={() => run(() => retryPixAction(ws, t.id), () => 'Voltou para conferência. Antes de enviar, veja no grupo se ele já chegou.')}>Conferir de novo</button>
                  <button type="button" className={ghost} disabled={busy} onClick={() => run(() => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>
                </span>
              )}
            />
          </div>
        )}
      </section>

      <section className={cn(box, 'mt-4 p-4')}>
        <h2 className="text-[16px] font-bold text-[#F7F5F1]">2. Esperando o Pix da Meta ({waiting.length})</h2>
        {waiting.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#8E8A86]">Nenhum pedido aberto.</p>
        ) : (
          <List
            items={waiting}
            amount={(t) => <AmountEdit key={`${t.id}-${t.amount}`} value={t.amount} disabled={busy} onSave={(v) => run(() => setAmountAction(ws, t.id, v), () => 'Valor alterado.')} />}
            right={(t) => <button type="button" className={ghost} disabled={busy} onClick={() => run(() => cancelPixAction(ws, t.id), () => 'Cancelado.')}>Cancelar</button>}
          />
        )}
      </section>

      <section className={cn(box, 'mt-4 p-4')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-[#F7F5F1]">3. Contas Pix ({accounts.length})</h2>
            <p className="mt-1 text-[12px] text-[#8E8A86]">As com saldo baixo já vêm marcadas. Você pode mudar o valor.</p>
          </div>
          <button
            type="button"
            className={primary}
            disabled={busy || !selected.length}
            onClick={() =>
              run(
                () => requestPixAction(ws, selected.map((a) => ({ accountId: a.id, amount: parseMoney(amountOf(a)) }))),
                (r) => {
                  if (!r.ok) return
                  setPicked({})
                  return `${r.created} pedido(s) criado(s).${r.errors.length ? ` ${r.errors[0]}` : ''}`
                },
              )
            }
          >
            Pedir Pix de {selected.length} · {formatBRL(selected.reduce((s, a) => s + parseMoney(amountOf(a)), 0))}
          </button>
        </div>
        {stale && <p className="mt-3 rounded-[8px] border border-[#FBBF24]/40 bg-[#FBBF24]/10 p-3 text-[13px] text-[#FCD34D]">Alguns saldos foram lidos há mais de 3 horas ({when(oldest!)}). Clique em Sincronizar no topo antes de pedir.</p>}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1020px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#222225] font-mono text-[10px] uppercase tracking-[0.08em] text-[#8E8A86]">
                {['', 'Cliente e conta', 'Grupo', 'Saldo', 'Dura', 'Valor', 'Regra', ''].map((h, i) => (
                  <th key={i} className="px-3 py-2.5">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const locked = Boolean(a.problem) || busyAccounts.has(a.id)
                return (
                  <tr key={a.id} className="border-b border-[#1A1A1D] last:border-0">
                    <td className="px-3 py-2.5"><input type="checkbox" aria-label={`Pedir Pix de ${a.clientName ?? a.name}`} disabled={locked} checked={!locked && (picked[a.id] ?? a.suggestion.due)} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.checked })} /></td>
                    <td className="px-3 py-2.5"><b className="block text-[#F7F5F1]">{a.clientName ?? a.name}</b><span className="text-[11px] text-[#8E8A86]">{a.name} · {a.externalId}</span></td>
                    <td className="px-3 py-2.5">{a.problem ? <span className="text-[#FF8A90]">{a.problem}. <Link href={`/a/${ws}/relatorios`} className="underline">Corrigir</Link></span> : a.groupName}</td>
                    <td className="px-3 py-2.5 tabular-nums">{a.prepaid ? formatBRL(a.balance) : 'Pós-paga'}</td>
                    <td className={cn('px-3 py-2.5 tabular-nums', a.suggestion.due && 'font-bold text-[#FF6A3D]')}>{a.suggestion.daysLeft === null ? '—' : `${Math.floor(a.suggestion.daysLeft)} dia(s)`}</td>
                    <td className="px-3 py-2.5"><input inputMode="decimal" aria-label={`Valor de ${a.clientName ?? a.name}`} className={cn(input, 'w-24')} disabled={locked} value={amountOf(a)} onChange={(e) => setAmounts({ ...amounts, [a.id]: e.target.value })} /></td>
                    <td className="px-3 py-2.5 text-[12px] text-[#AFAAA3]">{busyAccounts.has(a.id) ? 'Pedido aberto' : !a.rule.active ? 'Desligada' : a.rule.dailyEnabled ? `Todo dia ${formatBRL(a.rule.dailyAmount ?? 0)}` : a.rule.fixedAmount ? `Fixo ${formatBRL(a.rule.fixedAmount)}` : `Completa ${a.rule.targetDays} dias`}</td>
                    <td className="px-3 py-2.5 text-right"><button type="button" className={ghost} onClick={() => setRule(a)}>Editar</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className={cn(box, 'mt-4 p-4')}>
        <h2 className="text-[16px] font-bold text-[#F7F5F1]">Mensagem e teste</h2>
        <label className="mt-3 block text-[12px] text-[#AFAAA3]">
          Mensagem ({'{saudacao}'} vira Bom dia, Boa tarde ou Boa noite)
          <textarea value={cfg.message} maxLength={1000} onChange={(e) => setCfg({ ...cfg, message: e.target.value })} className="mt-1 block min-h-[70px] w-full rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] p-2.5 text-[13px] text-[#ECE9E3]" />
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
          <button type="button" className={primary} disabled={busy} onClick={() => run(() => saveConfigAction(ws, cfg), () => 'Salvo.')}>Salvar</button>
          <button type="button" className={ghost} disabled={busy || !config.testGroupJid} onClick={() => run(() => sendTestAction(ws), (r) => (r.ok ? `Teste enviado para o grupo ${r.group}.` : undefined))}>Enviar teste (QR falso)</button>
        </div>
      </section>

      <section className={cn(box, 'mt-4 p-4')}>
        <h2 className="text-[16px] font-bold text-[#F7F5F1]">Histórico</h2>
        {history.length === 0 ? <p className="mt-2 text-[13px] text-[#8E8A86]">Nada enviado ainda.</p> : <List items={history} right={(t) => <span className={t.status === 'enviado' ? 'text-[#34D399]' : 'text-[#8E8A86]'}>{t.status === 'enviado' ? `Enviado ${when(t.sentAt)}` : 'Cancelado'}</span>} />}
      </section>

      {rule && <RuleModal acc={rule} busy={busy} onClose={() => setRule(null)} onSave={async (r) => { if (await run(() => saveRuleAction(ws, { accountId: rule.id, ...r }), () => 'Regra salva.')) setRule(null) }} />}
      {paste && <PasteModal busy={busy} onClose={() => setPaste(false)} onSave={async (v) => { if (await run(() => pastePixAction(ws, v), (r) => (r.ok ? `Pix guardado para ${r.clientName}. Confira antes de enviar.` : undefined))) setPaste(false) }} />}
      {confirm && (
        <Modal title="Conferir antes de enviar" description="Cada Pix vai para o grupo mostrado. Depois de enviado, não dá para desfazer." onClose={() => setConfirm(null)} width="max-w-2xl">
          <ul className="m-0 max-h-[50vh] list-none space-y-2 overflow-y-auto p-0">
            {confirm.map((t) => (
              <li key={t.id} className="rounded-[8px] border border-[#2A2A2E] p-3 text-[13px]">
                <div className="flex justify-between gap-3"><b className="text-[#F7F5F1]">{t.clientName}</b><b className="tabular-nums">{formatBRL(t.amount)}</b></div>
                <p className="mt-1 text-[12px] text-[#AFAAA3]">Conta {t.accountName} · {t.externalId}</p>
                <p className="text-[12px] text-[#6EE7B7]">Vai para o grupo: {t.groupName}</p>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={cn(primary, 'mt-4 w-full')}
            disabled={busy}
            onClick={() =>
              run(
                () => approvePixAction(ws, confirm.map((t) => ({ id: t.id, updatedAt: t.updatedAt, amount: t.amount, groupJid: t.groupJid, clientId: t.clientId }))),
                (r) => {
                  setConfirm(null)
                  if (r.ok) return `${r.approved} liberado(s) para envio.${r.errors.length ? ` Bloqueado: ${r.errors.join(' ')}` : ''}`
                },
              )
            }
          >
            OK, enviar {confirm.length} Pix · {formatBRL(total(confirm))}
          </button>
        </Modal>
      )}
      <Toast message={toast} />
    </div>
  )
}

function List({ items, left, right, amount }: { items: TopupView[]; left?: (t: TopupView) => React.ReactNode; right: (t: TopupView) => React.ReactNode; amount?: (t: TopupView) => React.ReactNode }) {
  return (
    <ul className="m-0 mt-3 list-none space-y-2 p-0">
      {items.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[8px] border border-[#222225] bg-[#0B0B0C] px-3 py-2.5 text-[13px]">
          {left?.(t)}
          <span className="min-w-[200px] flex-1"><b className="block text-[#F7F5F1]">{t.clientName}</b><span className="text-[11px] text-[#8E8A86]">{t.accountName} · {t.externalId}</span></span>
          <span className="min-w-[180px] flex-1 text-[12px] text-[#AFAAA3]">Grupo: {t.groupName}<span className="block text-[11px] text-[#8E8A86]">{ORIGIN[t.origin]}{t.codeEnd ? ` · código …${t.codeEnd}` : ''}{t.via === 'colado' ? ' · colado à mão' : ''}{t.expiresAt ? ` · vence ${when(t.expiresAt)}` : ''}</span></span>
          {amount ? amount(t) : <b className="tabular-nums">{formatBRL(t.amount)}</b>}
          {right(t)}
          {t.error && <span role="alert" className="w-full text-[12px] text-[#FF8A90]">{t.error}</span>}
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
  const [r, setR] = useState({ ...acc.rule, fixed: acc.rule.fixedAmount ? showMoney(acc.rule.fixedAmount) : '', daily: acc.rule.dailyAmount ? showMoney(acc.rule.dailyAmount) : '' })
  const row = 'flex items-center justify-between gap-3 py-1.5 text-[13px]'
  return (
    <Modal title={`Regra · ${acc.clientName ?? acc.name}`} description={`Conta ${acc.externalId}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ active: r.active, fixedAmount: r.fixed.trim() ? parseMoney(r.fixed) : null, targetDays: r.targetDays, lowDays: r.lowDays, dailyEnabled: r.dailyEnabled, dailyAmount: r.daily.trim() ? parseMoney(r.daily) : null })
        }}
      >
        <label className={row}>Avisar quando o saldo baixar<input type="checkbox" checked={r.active} onChange={(e) => setR({ ...r, active: e.target.checked })} /></label>
        <label className={row}>Avisar com quantos dias de saldo<input type="number" min={0} max={30} className={cn(input, 'w-20')} value={r.lowDays} onChange={(e) => setR({ ...r, lowDays: Number(e.target.value) })} /></label>
        <label className={row}>Completar quantos dias de gasto<input type="number" min={1} max={60} className={cn(input, 'w-20')} value={r.targetDays} onChange={(e) => setR({ ...r, targetDays: Number(e.target.value) })} /></label>
        <label className={row}>Valor fixo em R$ (vazio = calcular)<input inputMode="decimal" className={cn(input, 'w-24')} value={r.fixed} onChange={(e) => setR({ ...r, fixed: e.target.value })} /></label>
        <label className={row}>Pedir todos os dias<input type="checkbox" checked={r.dailyEnabled} onChange={(e) => setR({ ...r, dailyEnabled: e.target.checked })} /></label>
        {r.dailyEnabled && <label className={row}>Valor de cada dia em R$<input inputMode="decimal" required className={cn(input, 'w-24')} value={r.daily} onChange={(e) => setR({ ...r, daily: e.target.value })} /></label>}
        <button type="submit" className={cn(primary, 'mt-3 w-full')} disabled={busy}>Salvar regra</button>
      </form>
    </Modal>
  )
}

function PasteModal({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: (v: { accountId: string; amount: number; code: string }) => void }) {
  const [v, setV] = useState({ accountId: '', amount: '', code: '' })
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
        <label className="block">Código Pix<textarea required className="mt-1 block min-h-[90px] w-full rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] p-2.5 font-mono text-[11px] text-[#ECE9E3]" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} /></label>
        <button type="submit" className={cn(primary, 'w-full')} disabled={busy}>Guardar para conferência</button>
      </form>
    </Modal>
  )
}
