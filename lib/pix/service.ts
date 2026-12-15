/** Abastecimento PIX — leitura, criação e captura. SOMENTE servidor (cliente service role, depois de validar papel/chave). */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fundingLabel } from '../db/overview'
import { spToday } from '../overview-range'
import { spDayStartIso } from '../whatsapp/schedule'
import { accountDigits, autoAmount, autoDueToday, blockReason, DEFAULT_RULE, parsePix, suggest, type Live, type PixRule, type Suggestion } from './rules'

export const OPEN_STATUS = ['aguardando_pix', 'recebido', 'agendado', 'enviando']
export const TOPUP_FIELDS =
  'id, ad_account_id, client_id, external_account_id, account_name, client_name, group_jid, group_name, amount, origin, day, status, pix_code, captured_at, captured_via, expires_at, approved_at, sent_at, error, created_at, updated_at'

export type PixAccount = {
  id: string
  externalId: string
  name: string
  clientId: string | null
  clientName: string | null
  groupJid: string | null
  groupName: string | null
  /** Motivo que impede abastecer (null = pronta). */
  problem: string | null
  balance: number
  prepaid: boolean
  dailySpend: number
  syncedAt: string | null
  rule: PixRule
  suggestion: Suggestion
  /** Hora ("09:41") em que já saiu um Pix para esta conta HOJE (São Paulo); null = ainda não. Só um por dia. */
  sentToday: string | null
}

type AccRow = Record<string, any>

async function liveLinks(db: SupabaseClient, ws: string) {
  const [{ data: accs, error: e1 }, { data: targets, error: e2 }, { data: groups, error: e3 }] = await Promise.all([
    db
      .from('ad_accounts')
      .select('id, external_account_id, name, client_id, balance, spend_7d, spend_month, unbilled_amount, funding_kind, funding_override, account_type, is_watched, status, last_synced_at, clients ( id, name, archived_at )')
      .eq('workspace_id', ws)
      .eq('platform', 'meta'),
    db.from('report_targets').select('ad_account_id, group_jid, group_name').eq('workspace_id', ws).not('group_jid', 'is', null),
    db.from('whatsapp_groups').select('jid, name').eq('workspace_id', ws).limit(1000),
  ])
  if (e1 || e2 || e3) throw new Error('Não consegui ler as contas e os grupos.')
  const groupOf = new Map((targets ?? []).map((t) => [t.ad_account_id as string, t]))
  const names = new Map((groups ?? []).map((g) => [g.jid as string, g.name as string]))
  const clientOf = new Map((accs ?? []).map((a: AccRow) => [a.id as string, a.client_id as string | null]))
  const clientsByGroup = new Map<string, Set<string>>()
  for (const t of targets ?? []) {
    const c = clientOf.get(t.ad_account_id as string)
    if (!c) continue
    const set = clientsByGroup.get(t.group_jid as string) ?? new Set<string>()
    set.add(c)
    clientsByGroup.set(t.group_jid as string, set)
  }
  const live = (id: string): Live | null => {
    const a = (accs ?? []).find((x: AccRow) => x.id === id) as AccRow | undefined
    if (!a) return null
    const jid = (groupOf.get(id)?.group_jid as string | undefined) ?? null
    const set = jid ? clientsByGroup.get(jid) : undefined
    return {
      external_account_id: a.external_account_id,
      client_id: a.client_id,
      group_jid: jid,
      groupExists: Boolean(jid && names.has(jid)),
      groupOtherClients: set && a.client_id ? Array.from(set).filter((c) => c !== a.client_id).length : 0,
    }
  }
  return { accs: (accs ?? []) as AccRow[], groupOf, names, live }
}

const clientRow = (a: AccRow) => (Array.isArray(a.clients) ? a.clients[0] : a.clients) as { id: string; name: string; archived_at: string | null } | null

/** Contas Pix acompanhadas, com regra, saldo e o que falta para abastecer. */
export async function loadPixAccounts(db: SupabaseClient, ws: string): Promise<PixAccount[]> {
  const [{ accs, groupOf, names, live }, { data: rules, error }, { data: sent }] = await Promise.all([
    liveLinks(db, ws),
    db.from('pix_rules').select('*').eq('workspace_id', ws),
    // Último valor enviado de cada conta: referência para a conta zerada que parou de gastar.
    db.from('pix_topups').select('ad_account_id, amount, sent_at').eq('workspace_id', ws).eq('status', 'enviado').order('sent_at', { ascending: false }).limit(500),
  ])
  if (error) throw new Error('Falta atualizar o banco para usar o Abastecimento PIX.')
  const lastAmount = new Map<string, number>()
  for (const t of sent ?? []) if (!lastAmount.has(t.ad_account_id as string)) lastAmount.set(t.ad_account_id as string, Number(t.amount) || 0)
  const dayStart = spDayStartIso()
  const hhmm = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })
  const sentToday = new Map<string, string>()
  for (const t of sent ?? []) if (t.sent_at && (t.sent_at as string) >= dayStart && !sentToday.has(t.ad_account_id as string)) sentToday.set(t.ad_account_id as string, hhmm.format(new Date(t.sent_at as string)))
  const LEVEL = { zerada: 0, baixo: 1, ok: 2, pos: 3 } as const
  return accs
    .filter((a) => a.is_watched && fundingLabel(a as never) === 'pix')
    .map((a) => {
      const r = (rules ?? []).find((x) => x.ad_account_id === a.id)
      const rule: PixRule = r
        ? { active: r.active, fixedAmount: r.fixed_amount == null ? null : Number(r.fixed_amount), targetDays: r.target_days, lowDays: r.low_days, dailyEnabled: r.daily_enabled, dailyAmount: r.daily_amount == null ? null : Number(r.daily_amount), days: Array.isArray(r.daily_days) && r.daily_days.length ? r.daily_days.map(Number) : null }
        : DEFAULT_RULE
      const c = clientRow(a)
      const l = live(a.id)!
      const balance = Number(a.balance) || 0
      const prepaid = a.funding_kind === 'pix' || a.account_type === 'prepaid'
      const spend7d = Number(a.spend_7d) || 0
      return {
        id: a.id,
        externalId: accountDigits(a.external_account_id),
        name: a.name,
        clientId: a.client_id,
        clientName: c?.name ?? null,
        groupJid: l.group_jid,
        groupName: l.group_jid ? names.get(l.group_jid) ?? groupOf.get(a.id)?.group_name ?? null : null,
        problem: !c || c.archived_at ? 'Sem cliente ligado' : !l.group_jid ? 'Sem grupo do WhatsApp' : !l.groupExists ? 'Grupo não encontrado no WhatsApp' : l.groupOtherClients ? 'Grupo ligado a outro cliente' : null,
        balance,
        prepaid,
        dailySpend: spend7d / 7,
        syncedAt: a.last_synced_at,
        rule,
        sentToday: sentToday.get(a.id) ?? null,
        suggestion: suggest(rule, { balance, spend7d, prepaid, unbilled: Number(a.unbilled_amount) || 0, spendMonth: Number((a as { spend_month?: unknown }).spend_month) || 0, lastAmount: lastAmount.get(a.id) ?? null }),
      }
    })
    .sort((x, y) => Number(Boolean(x.sentToday)) - Number(Boolean(y.sentToday)) || LEVEL[x.suggestion.level] - LEVEL[y.suggestion.level] || Number(y.suggestion.due) - Number(x.suggestion.due) || (x.suggestion.daysLeft ?? 999) - (y.suggestion.daysLeft ?? 999) || (x.clientName ?? x.name).localeCompare(y.clientName ?? y.name, 'pt-BR'))
}

/** Já saiu um Pix para esta conta HOJE (São Paulo)? Devolve a hora do envio ("09:41") ou null. Um abastecimento por conta por dia. */
export async function sentTodayAt(db: SupabaseClient, ws: string, accountId: string, exceptId?: string): Promise<string | null> {
  let q = db.from('pix_topups').select('id, sent_at').eq('workspace_id', ws).eq('ad_account_id', accountId).eq('status', 'enviado').gte('sent_at', spDayStartIso()).limit(2)
  if (exceptId) q = q.neq('id', exceptId)
  const { data } = await q
  const at = data?.[0]?.sent_at as string | undefined
  return at ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(at)) : null
}

/** Abre um abastecimento, congelando cliente, conta e grupo. Erro em texto simples. */
export async function openTopup(db: SupabaseClient, ws: string, acc: PixAccount, amount: number, origin: 'saldo' | 'diario' | 'manual', userId: string | null): Promise<{ id: string } | { error: string }> {
  if (acc.problem || !acc.clientId || !acc.groupJid) return { error: `${acc.clientName ?? acc.name}: ${acc.problem ?? 'cadastro incompleto'}.` }
  const sent = await sentTodayAt(db, ws, acc.id)
  if (sent) return { error: `${acc.clientName}: já recebeu abastecimento hoje (enviado às ${sent}). Só um por dia.` }
  if (!Number.isFinite(amount) || amount < 1 || amount > 20000) return { error: `${acc.clientName}: valor inválido.` }
  const { data, error } = await db
    .from('pix_topups')
    .insert({
      workspace_id: ws,
      ad_account_id: acc.id,
      client_id: acc.clientId,
      external_account_id: `act_${acc.externalId}`,
      account_name: acc.name,
      client_name: acc.clientName,
      group_jid: acc.groupJid,
      group_name: acc.groupName ?? '',
      amount: Math.round(amount * 100) / 100,
      origin,
      day: spToday(),
      created_by: userId,
    })
    .select('id')
    .single()
  if (error) return { error: error.code === '23505' ? `${acc.clientName}: já existe um abastecimento aberto para esta conta.` : `${acc.clientName}: não consegui criar o abastecimento.` }
  return { id: data.id }
}

/** Pedidos automáticos de hoje, nos dias marcados de cada conta (um por conta por dia; cancelado hoje não volta). */
export async function ensureDaily(db: SupabaseClient, ws: string, accounts: PixAccount[], now = new Date()): Promise<void> {
  const list = accounts.filter((a) => autoDueToday(a.rule, now) && !a.problem)
  if (!list.length) return
  const { data: existing } = await db.from('pix_topups').select('ad_account_id').eq('workspace_id', ws).eq('origin', 'diario').eq('day', spToday())
  const done = new Set((existing ?? []).map((x) => x.ad_account_id as string))
  for (const a of list) if (!done.has(a.id)) await openTopup(db, ws, a, autoAmount(a.rule)!, 'diario', null)
}

export type Capture = { accountId: string; amount: number; code: string; expiresAt: string | null; via: 'extensao' | 'colado' }

/** Recebe o Pix gerado na Meta e liga à conta certa pelo NÚMERO da conta. Nada é enviado aqui. */
export async function capturePix(db: SupabaseClient, ws: string, c: Capture): Promise<{ ok: true; id: string; clientName: string } | { ok: false; error: string }> {
  const p = parsePix(c.code)
  if (!p.ok) return p
  if (p.amount !== null && Math.abs(p.amount - c.amount) > 0.004) return { ok: false, error: 'O valor da tela é diferente do valor dentro do Pix.' }
  if (c.expiresAt && !(Date.parse(c.expiresAt) > Date.now())) return { ok: false, error: 'Este Pix já venceu.' }
  const digits = accountDigits(c.accountId)
  const acc = digits ? (await loadPixAccounts(db, ws)).find((a) => a.externalId === digits) : undefined
  if (!acc) return { ok: false, error: 'Esta conta não está entre as contas Pix acompanhadas no Undercut.' }
  if (acc.problem) return { ok: false, error: `${acc.clientName ?? acc.name}: ${acc.problem}.` }

  const { data: open } = await db.from('pix_topups').select('id, status, amount').eq('workspace_id', ws).eq('ad_account_id', acc.id).in('status', OPEN_STATUS).maybeSingle()
  if (open && open.status !== 'aguardando_pix') return { ok: false, error: `${acc.clientName}: já há um Pix recebido para esta conta. Envie ou cancele antes.` }
  if (open && Math.abs(Number(open.amount) - c.amount) > 0.004) return { ok: false, error: `${acc.clientName}: o pedido é de R$ ${Number(open.amount).toFixed(2).replace('.', ',')}, mas o Pix é de R$ ${c.amount.toFixed(2).replace('.', ',')}.` }
  let id = open?.id as string | undefined
  if (!id) {
    const made = await openTopup(db, ws, acc, c.amount, 'manual', null)
    if ('error' in made) return { ok: false, error: made.error }
    id = made.id
  }
  const { data, error } = await db
    .from('pix_topups')
    .update({ status: 'recebido', pix_code: p.code, pix_hash: createHash('sha256').update(p.code).digest('hex'), captured_at: new Date().toISOString(), captured_via: c.via, expires_at: c.expiresAt, error: null })
    .eq('workspace_id', ws)
    .eq('id', id)
    .eq('status', 'aguardando_pix')
    .select('id')
  if (error || !data?.length) {
    if (!open) await db.from('pix_topups').delete().eq('workspace_id', ws).eq('id', id).eq('status', 'aguardando_pix')
    return { ok: false, error: error?.code === '23505' ? 'Este código Pix já foi usado em outro abastecimento.' : 'Não consegui guardar o Pix. Tente de novo.' }
  }
  return { ok: true, id, clientName: acc.clientName! }
}

/** Confere de novo cliente, conta, grupo, valor e validade com os dados de AGORA. */
export async function checkTopup(db: SupabaseClient, ws: string, t: AccRow): Promise<string | null> {
  const sent = await sentTodayAt(db, ws, t.ad_account_id, t.id)
  if (sent) return `Esta conta já recebeu abastecimento hoje (enviado às ${sent}). Só um por dia: cancele este.`
  const { live } = await liveLinks(db, ws)
  return blockReason(t as never, live(t.ad_account_id))
}
