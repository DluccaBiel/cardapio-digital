/** Envio do Abastecimento PIX no grupo do cliente (Evolution). Nunca reenvia sozinho. SOMENTE servidor. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { audit } from '../audit'
import * as evo from '../whatsapp/evolution'
import { pixCardPng } from './card'
import { accountDigits, pixMessage } from './rules'
import { checkTopup, TOPUP_FIELDS } from './service'

const STALE_MS = 10 * 60_000
const DEFAULT_MESSAGE = '{saudacao} Time, segue nosso abastecimento de PIX 🚀'

export async function pixTemplate(db: SupabaseClient, ws: string): Promise<string> {
  const { data } = await db.from('pix_config').select('message').eq('workspace_id', ws).maybeSingle()
  return data?.message || DEFAULT_MESSAGE
}

/** Um abastecimento aprovado (o mais antigo). true = enviou ou tentou. */
export async function sendNextPix(db: SupabaseClient, ws: string, name: string): Promise<boolean> {
  await db
    .from('pix_topups')
    .update({ status: 'falhou', error: 'Envio interrompido. Confira no grupo se o Pix chegou antes de tentar de novo.' })
    .eq('workspace_id', ws)
    .eq('status', 'enviando')
    .lt('updated_at', new Date(Date.now() - STALE_MS).toISOString())

  const { data: next, error } = await db.from('pix_topups').select(TOPUP_FIELDS).eq('workspace_id', ws).eq('status', 'agendado').order('approved_at').limit(1)
  const t = error ? null : next?.[0]
  if (!t) return false
  const { data: claimed } = await db.from('pix_topups').update({ status: 'enviando', error: null }).eq('workspace_id', ws).eq('id', t.id).eq('status', 'agendado').select('id')
  if (!claimed?.length) return false
  const save = (patch: Record<string, unknown>) => db.from('pix_topups').update(patch).eq('workspace_id', ws).eq('id', t.id)

  let png: string
  let text: string
  try {
    const block = await checkTopup(db, ws, t)
    if (block) throw new Error(block)
    png = await pixCardPng({ accountName: t.account_name, accountId: accountDigits(t.external_account_id), amount: Number(t.amount), expiresAt: t.expires_at, code: t.pix_code! })
    text = pixMessage(await pixTemplate(db, ws))
  } catch (e) {
    await save({ status: 'falhou', error: (e instanceof Error ? e.message : 'Não passou na conferência.').slice(0, 300) })
    return true
  }
  try {
    await evo.sendImage(name, t.group_jid, png, t.pix_code!)
  } catch (e) {
    // Sem resposta não quer dizer "não chegou": quem decide reenviar é a pessoa.
    await save({ status: 'falhou', error: `${e instanceof Error ? e.message : 'Falha no envio.'} Confira no grupo se o Pix chegou antes de tentar de novo.`.slice(0, 300), sent_at: new Date().toISOString() })
    return true
  }
  let note: string | null = null
  try {
    await new Promise((r) => setTimeout(r, 1500))
    await evo.sendText(name, t.group_jid, text)
  } catch {
    note = 'O Pix chegou, mas a mensagem de texto pode não ter chegado.'
  }
  await save({ status: 'enviado', sent_at: new Date().toISOString(), error: note })
  await audit({ workspaceId: ws, actorType: 'system', actorId: null, action: 'pix_topup.sent', entityType: 'pix_topup', entityId: t.id, metadata: { amount: Number(t.amount) } }).catch(() => undefined)
  return true
}
