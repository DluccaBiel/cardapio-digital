'use server'

import { revalidatePath } from 'next/cache'
import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import { pixAllowed } from '../../../../lib/access'
import { audit } from '../../../../lib/audit'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { pixCardPng } from '../../../../lib/pix/card'
import { crc16, pixMessage } from '../../../../lib/pix/rules'
import { pixTemplate } from '../../../../lib/pix/send'
import { capturePix, checkTopup, loadPixAccounts, openTopup, TOPUP_FIELDS } from '../../../../lib/pix/service'
import { createAdminClient } from '../../../../lib/supabaseAdmin'
import { createServerClient } from '../../../../lib/supabaseServer'
import { whatsappTick } from '../../../../lib/whatsapp/dispatch'
import * as evo from '../../../../lib/whatsapp/evolution'

type Fail = { ok: false; error: string }
const fail = (error: string): Fail => ({ ok: false, error })

/** Dinheiro real: só dono/coordenador; em workspace de gestor, só com o menu liberado pelo ADM. */
async function ctx(ws: string) {
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { error: 'Workspace não encontrado.' } as const
  if (!['owner', 'coordenador'].includes(workspace.role)) return { error: 'Somente dono ou coordenador mexe no Abastecimento PIX.' } as const
  if (!(await pixAllowed(workspace.id))) return { error: 'Abastecimento PIX não liberado neste workspace.' } as const
  const { data } = await createServerClient().auth.getUser()
  if (!data.user) return { error: 'Sessão expirada. Entre de novo.' } as const
  return { ws: workspace.id, userId: data.user.id, db: createAdminClient() } as const
}
const refresh = (ws: string) => revalidatePath(`/a/${ws}/abastecimento-pix`)
const uuid = z.string().uuid()
const money = z.number().min(1, 'O valor mínimo é R$ 1.').max(20000, 'O valor máximo é R$ 20.000.')

export async function requestPixAction(ws: string, input: unknown): Promise<{ ok: true; created: number; errors: string[] } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = z.array(z.object({ accountId: uuid, amount: money })).min(1).max(100).safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  try {
    const accounts = await loadPixAccounts(c.db, c.ws)
    let created = 0
    const errors: string[] = []
    for (const i of p.data) {
      const acc = accounts.find((a) => a.id === i.accountId)
      const r = acc ? await openTopup(c.db, c.ws, acc, i.amount, 'saldo', c.userId) : { error: 'Conta não encontrada.' }
      if ('error' in r) errors.push(r.error)
      else {
        created += 1
        await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'pix_topup.request', entityType: 'pix_topup', entityId: r.id, metadata: { amount: i.amount } })
      }
    }
    refresh(ws)
    return { ok: true, created, errors }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Não consegui criar os pedidos.')
  }
}

export async function setAmountAction(ws: string, id: string, amount: number): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const a = money.safeParse(amount)
  if (!uuid.safeParse(id).success || !a.success) return fail('Valor inválido.')
  // Depois que o Pix chega, o valor é o do código: só dá para mudar antes.
  const { data } = await c.db.from('pix_topups').update({ amount: a.data }).eq('workspace_id', c.ws).eq('id', id).eq('status', 'aguardando_pix').select('id')
  if (!data?.length) return fail('O Pix já chegou. Cancele e peça outro para mudar o valor.')
  refresh(ws)
  return { ok: true }
}

export async function pastePixAction(ws: string, input: unknown): Promise<{ ok: true; clientName: string } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = z.object({ accountId: z.string().trim().regex(/^(act_)?\d{5,25}$/, 'Digite o número da conta que aparece na Meta.'), amount: money, code: z.string().min(50, 'Cole o código Pix inteiro.').max(700) }).safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  try {
    const r = await capturePix(c.db, c.ws, { ...p.data, expiresAt: null, via: 'colado' })
    if (!r.ok) return r
    await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'pix_topup.capture', entityType: 'pix_topup', entityId: r.id, metadata: { via: 'colado' } })
    refresh(ws)
    return { ok: true, clientName: r.clientName }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Não consegui guardar o Pix.')
  }
}

const approveSchema = z.array(z.object({ id: uuid, updatedAt: z.string().max(60), amount: z.number(), groupJid: z.string().max(80), clientId: uuid })).min(1).max(100)

/** OK: só libera exatamente o que estava na tela (mesmo valor, cliente, grupo e versão). */
export async function approvePixAction(ws: string, input: unknown): Promise<{ ok: true; approved: number; errors: string[] } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = approveSchema.safeParse(input)
  if (!p.success) return fail('Dados inválidos.')
  let approved = 0
  const errors: string[] = []
  try {
    for (const i of p.data) {
      const { data: t } = await c.db.from('pix_topups').select(TOPUP_FIELDS).eq('workspace_id', c.ws).eq('id', i.id).maybeSingle()
      if (!t || t.status !== 'recebido' || t.updated_at !== i.updatedAt || Number(t.amount) !== i.amount || t.group_jid !== i.groupJid || t.client_id !== i.clientId) {
        errors.push(`${t?.client_name ?? 'Abastecimento'}: mudou depois que você abriu a tela. Confira de novo.`)
        continue
      }
      const block = await checkTopup(c.db, c.ws, t)
      if (block) {
        await c.db.from('pix_topups').update({ error: block }).eq('workspace_id', c.ws).eq('id', i.id).eq('status', 'recebido')
        errors.push(`${t.client_name}: ${block}`)
        continue
      }
      const { data: won } = await c.db
        .from('pix_topups')
        .update({ status: 'agendado', approved_by: c.userId, approved_at: new Date().toISOString(), error: null })
        .eq('workspace_id', c.ws)
        .eq('id', i.id)
        .eq('status', 'recebido')
        .eq('updated_at', i.updatedAt)
        .select('id')
      if (won?.length) {
        approved += 1
        await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'pix_topup.approve', entityType: 'pix_topup', entityId: i.id, metadata: { amount: i.amount } })
      } else errors.push(`${t.client_name}: mudou agora. Confira de novo.`)
    }
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'Falha ao conferir.')
  }
  // Depois do OK, o servidor continua enviando sozinho (até ~4 min, ≥ 20 s entre mensagens):
  // não precisa deixar a tela aberta nem ligar nada pelo terminal. A tela e o relógio só completam o que sobrar.
  if (approved > 0) waitUntil(whatsappTick(c.db, c.ws, Date.now() + 240_000).catch(() => undefined))
  refresh(ws)
  return { ok: true, approved, errors }
}

export async function cancelPixAction(ws: string, id: string): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(id).success) return fail('Abastecimento inválido.')
  const { data } = await c.db.from('pix_topups').update({ status: 'cancelado' }).eq('workspace_id', c.ws).eq('id', id).in('status', ['aguardando_pix', 'recebido', 'agendado', 'falhou']).select('id')
  if (!data?.length) return fail('Não dá mais para cancelar.')
  await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'pix_topup.cancel', entityType: 'pix_topup', entityId: id })
  refresh(ws)
  return { ok: true }
}

/** Falhou → volta para conferência (não reenvia sozinho). */
export async function retryPixAction(ws: string, id: string): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(id).success) return fail('Abastecimento inválido.')
  const { data, error } = await c.db.from('pix_topups').update({ status: 'recebido', approved_by: null, approved_at: null, sent_at: null }).eq('workspace_id', c.ws).eq('id', id).eq('status', 'falhou').select('id')
  if (error?.code === '23505') return fail('Já há outro abastecimento aberto para esta conta.')
  if (!data?.length) return fail('Não consegui voltar.')
  refresh(ws)
  return { ok: true }
}

const ruleSchema = z
  .object({ accountId: uuid, active: z.boolean(), fixedAmount: money.nullable(), targetDays: z.number().int().min(1).max(60), lowDays: z.number().int().min(0).max(30), dailyEnabled: z.boolean(), dailyAmount: money.nullable(), days: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable() })
  .refine((v) => !v.dailyEnabled || v.dailyAmount !== null || v.fixedAmount !== null, { message: 'Informe o valor do pedido automático (ou um valor fixo).' })
  .refine((v) => !v.dailyEnabled || v.days !== null, { message: 'Marque pelo menos um dia da semana.' })

export async function saveRuleAction(ws: string, input: unknown): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = ruleSchema.safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  const r = p.data
  const { error } = await c.db.from('pix_rules').upsert(
    { workspace_id: c.ws, ad_account_id: r.accountId, active: r.active, fixed_amount: r.fixedAmount, target_days: r.targetDays, low_days: r.lowDays, daily_enabled: r.dailyEnabled, daily_amount: r.dailyAmount, daily_days: r.days && r.days.length < 7 ? Array.from(new Set(r.days)).sort() : null },
    { onConflict: 'workspace_id,ad_account_id' },
  )
  if (error) return fail('Não consegui salvar a regra.')
  await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'pix_rule.save', entityType: 'ad_account', entityId: r.accountId, metadata: { daily: r.dailyEnabled, days: r.days } })
  refresh(ws)
  return { ok: true }
}

export async function saveConfigAction(ws: string, input: unknown): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = z.object({ message: z.string().trim().min(1, 'Escreva a mensagem.').max(1000), testGroupJid: z.string().regex(/^[0-9-]+@g\.us$/).nullable() }).safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  const { error } = await c.db.from('pix_config').upsert({ workspace_id: c.ws, message: p.data.message, test_group_jid: p.data.testGroupJid }, { onConflict: 'workspace_id' })
  if (error) return fail('Não consegui salvar.')
  refresh(ws)
  return { ok: true }
}

/** Teste: QR falso (não paga nada) só no grupo de teste. Recusa grupo que seja de algum cliente. */
export async function sendTestAction(ws: string): Promise<{ ok: true; group: string } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const { data: cfg } = await c.db.from('pix_config').select('test_group_jid').eq('workspace_id', c.ws).maybeSingle()
  const jid = cfg?.test_group_jid as string | null | undefined
  if (!jid) return fail('Escolha o grupo de teste e salve antes.')
  const [{ count, error }, { data: group }] = await Promise.all([
    c.db.from('report_targets').select('id', { count: 'exact', head: true }).eq('workspace_id', c.ws).eq('group_jid', jid),
    c.db.from('whatsapp_groups').select('name').eq('workspace_id', c.ws).eq('jid', jid).maybeSingle(),
  ])
  if (error || (count ?? 1) > 0) return fail('Este grupo está ligado a um cliente. Escolha outro para testar.')
  if (!group) return fail('Grupo de teste não encontrado. Sincronize os grupos em Relatórios.')
  try {
    const name = evo.instanceName(c.ws)
    if ((await evo.connectionState(name)) !== 'open') return fail('O WhatsApp não está conectado. Conecte em Relatórios.')
    // Código de mentira: estrutura parecida, mas sem Pix de verdade (não é pagável).
    const body = '000201520400005303986540510.005802BR5917TESTE NAO PAGAR 06009SAO PAULO6304'
    const code = body + crc16(body)
    const png = await pixCardPng({ accountName: 'TESTE UNDERCUT', accountId: '000000000000000', amount: 10, expiresAt: null, code, test: true })
    await evo.sendImage(name, jid, png, 'TESTE - NÃO PAGAR')
    await evo.sendText(name, jid, `[TESTE] ${pixMessage(await pixTemplate(c.db, c.ws))}`)
    return { ok: true, group: group.name }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Falha no teste.')
  }
}

/** Envia o que já foi aprovado enquanto a tela está aberta. */
export async function pixTickAction(ws: string): Promise<{ ok: true; sent: number; connected: boolean } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  try {
    const r = await whatsappTick(c.db, c.ws, Date.now() + 25_000)
    refresh(ws)
    return { ok: true, sent: r.sent, connected: r.connected }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Falha no envio.')
  }
}

/** Conselho da IA sobre o que fazer agora. Só lê; manda à IA nomes, saldos, valores e status (sem código Pix nem grupo). */
export async function pixAssistAction(ws: string): Promise<{ ok: true; text: string } | Fail> {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!process.env.ANTHROPIC_API_KEY) return fail('A IA está desligada: falta cadastrar ANTHROPIC_API_KEY na Vercel. As dicas automáticas continuam valendo.')
  try {
    const accounts = await loadPixAccounts(c.db, c.ws)
    const { data: open } = await c.db
      .from('pix_topups')
      .select('client_name, amount, status, created_at, expires_at')
      .eq('workspace_id', c.ws)
      .in('status', ['aguardando_pix', 'recebido', 'agendado', 'enviando', 'falhou'])
      .limit(100)
    const { pixAdvice } = await import('../../../../lib/pix/advice')
    const text = await pixAdvice({
      agora: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      contas: accounts.slice(0, 80).map((a) => ({
        cliente: a.clientName ?? a.name,
        saldo: a.prepaid ? a.balance : 'pós-paga',
        gasto_dia: Math.round(a.dailySpend),
        dias_de_saldo: a.suggestion.daysLeft === null ? null : Math.floor(a.suggestion.daysLeft),
        precisa_pix: a.suggestion.due,
        valor_sugerido: a.suggestion.amount,
        problema: a.problem,
      })),
      pedidos: (open ?? []).map((t) => ({ cliente: t.client_name, valor: Number(t.amount), status: t.status, pedido_em: t.created_at, vence: t.expires_at })),
    })
    return { ok: true, text }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'A IA não respondeu agora.')
  }
}
