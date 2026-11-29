/**
 * Conexão do WhatsApp de um workspace via Evolution API — usado pelas server actions e pelo cron.
 * Escreve em whatsapp_sessions com o cliente admin (service role, só servidor): o status exibido no
 * painel é sempre o que a Evolution informa AGORA, nunca um valor antigo do banco.
 *
 * worker_seen_at passou a significar "última verificação real no servidor do WhatsApp".
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { brand } from '@undercut/brand'
import { SESSION_FIELDS, type WhatsappSession, type WhatsappStatus } from '../db/disparos'
import * as evo from './evolution'

export type LiveStatus = {
  session: WhatsappSession | null
  /** Servidor do WhatsApp (Evolution) respondeu agora. */
  apiOnline: boolean
  /** EVOLUTION_API_URL/KEY configuradas. */
  configured: boolean
  error: string | null
}

/** QR vale ~40 s na Evolution; depois disso, sem leitura, a instância volta a "close". */
const QR_TTL_MS = 60_000

export function webhookSecret(): string | null {
  return process.env.EVOLUTION_WEBHOOK_SECRET?.trim() || process.env.CRON_SECRET?.trim() || null
}

export function webhookUrl(): string | null {
  const secret = webhookSecret()
  if (!secret) return null
  const base = (process.env.HUB_PUBLIC_URL?.trim() || brand.baseUrl).replace(/\/+$/, '')
  return `${base}/api/whatsapp/webhook?token=${encodeURIComponent(secret)}`
}

const phoneOf = (jid: string | null | undefined) => (jid ? jid.split('@')[0]!.split(':')[0]! || null : null)

async function readSession(db: SupabaseClient, workspaceId: string): Promise<WhatsappSession | null> {
  const { data } = await db.from('whatsapp_sessions').select(SESSION_FIELDS).eq('workspace_id', workspaceId).maybeSingle()
  return (data as WhatsappSession | null) ?? null
}

async function writeSession(db: SupabaseClient, workspaceId: string, patch: Partial<WhatsappSession>): Promise<WhatsappSession | null> {
  const { data, error } = await db
    .from('whatsapp_sessions')
    .upsert({ workspace_id: workspaceId, ...patch }, { onConflict: 'workspace_id' })
    .select(SESSION_FIELDS)
    .maybeSingle()
  if (error) throw new Error(`Não consegui gravar o status do WhatsApp (${error.code ?? error.message}).`)
  return (data as WhatsappSession | null) ?? null
}

/** Consulta a Evolution e grava o status real. Nunca lança: em falha devolve o banco + apiOnline=false. */
export async function refreshStatus(db: SupabaseClient, workspaceId: string): Promise<LiveStatus> {
  const cur = await readSession(db, workspaceId)
  if (!evo.evolutionConfig()) {
    return { session: cur, apiOnline: false, configured: false, error: 'Servidor do WhatsApp não configurado.' }
  }
  try {
    const name = evo.instanceName(workspaceId)
    const inst = await evo.fetchInstance(name)
    const now = new Date()
    const qrFresh = Boolean(cur?.qr_data_url && cur.qr_updated_at && now.getTime() - Date.parse(cur.qr_updated_at) < QR_TTL_MS)
    const state = (inst?.connectionStatus ?? 'close') as string

    let patch: Partial<WhatsappSession>
    if (state === 'open') {
      patch = {
        status: 'ready',
        desired_state: 'connected',
        phone: phoneOf(inst?.ownerJid) ?? cur?.phone ?? null,
        display_name: inst?.profileName ?? cur?.display_name ?? null,
        qr_data_url: null,
        connected_at: cur?.status === 'ready' && cur.connected_at ? cur.connected_at : now.toISOString(),
        last_error: null,
      }
    } else if (state === 'connecting') {
      // Na Evolution, "connecting" é também o estado de "QR na tela esperando leitura".
      patch = qrFresh ? { status: 'qr' } : { status: 'connecting', qr_data_url: null }
    } else {
      const expired = cur?.status === 'qr' || cur?.status === 'connecting'
      patch = {
        status: 'disconnected',
        qr_data_url: null,
        phone: null,
        display_name: null,
        connected_at: null,
        ...(expired && !qrFresh ? { last_error: 'O QR code expirou sem leitura. Clique em Gerar QR code de novo.' } : {}),
      }
    }

    const changed = (Object.keys(patch) as (keyof WhatsappSession)[]).some((k) => (cur as any)?.[k] !== (patch as any)[k])
    const stale = !cur?.worker_seen_at || now.getTime() - Date.parse(cur.worker_seen_at) > 60_000
    const session = changed || stale || !cur ? await writeSession(db, workspaceId, { ...patch, worker_seen_at: now.toISOString() }) : { ...cur, ...patch }
    return { session, apiOnline: true, configured: true, error: null }
  } catch (e) {
    return { session: cur, apiOnline: false, configured: true, error: e instanceof Error ? e.message : 'Servidor do WhatsApp indisponível.' }
  }
}

/** Clique em "Gerar QR code": cria a instância se preciso e devolve o QR na hora. */
export async function startConnect(db: SupabaseClient, workspaceId: string): Promise<LiveStatus> {
  const name = evo.instanceName(workspaceId)
  if (!(await evo.fetchInstance(name))) await evo.createInstance(name)
  const hook = webhookUrl()
  if (hook) await evo.setWebhook(name, hook).catch(() => undefined)

  const r = await evo.connect(name)
  if (r.state === 'open' || !r.qr) return refreshStatus(db, workspaceId)

  const now = new Date().toISOString()
  const session = await writeSession(db, workspaceId, {
    desired_state: 'connected',
    status: 'qr',
    qr_data_url: r.qr,
    qr_updated_at: now,
    last_error: null,
    worker_seen_at: now,
  })
  return { session, apiOnline: true, configured: true, error: null }
}

/** Desvincula o número (logout na Evolution) e limpa o status. */
export async function disconnect(db: SupabaseClient, workspaceId: string): Promise<LiveStatus> {
  if (evo.evolutionConfig()) {
    await evo.logout(evo.instanceName(workspaceId)).catch((e) => {
      // Já desconectada/inexistente: segue limpando o status.
      if (!(e instanceof evo.EvolutionError) || (e.status ?? 500) >= 500) throw e
    })
  }
  const session = await writeSession(db, workspaceId, {
    desired_state: 'disconnected',
    status: 'disconnected',
    qr_data_url: null,
    phone: null,
    display_name: null,
    connected_at: null,
    sync_progress: null,
    sync_detail: null,
    last_error: null,
  })
  return { session, apiOnline: Boolean(evo.evolutionConfig()), configured: Boolean(evo.evolutionConfig()), error: null }
}

/** Lê os grupos do número conectado AGORA (só quando o usuário pede) e grava em whatsapp_groups. */
export async function syncGroups(db: SupabaseClient, workspaceId: string): Promise<{ count: number; syncedAt: string }> {
  const name = evo.instanceName(workspaceId)
  if ((await evo.connectionState(name)) !== 'open') throw new Error('Conecte o WhatsApp antes de sincronizar os grupos.')
  const groups = await evo.fetchGroups(name)
  const syncedAt = new Date().toISOString()
  const rows = groups.map((g) => ({ workspace_id: workspaceId, jid: g.jid, name: g.name, participants: g.participants, synced_at: syncedAt }))
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('whatsapp_groups').upsert(rows.slice(i, i + 200), { onConflict: 'workspace_id,jid' })
    if (error) throw new Error(`Não consegui gravar os grupos (${error.code ?? error.message}).`)
  }
  await db.from('whatsapp_groups').delete().eq('workspace_id', workspaceId).lt('synced_at', syncedAt) // saiu do grupo
  await db.from('whatsapp_sessions').update({ groups_synced_at: syncedAt }).eq('workspace_id', workspaceId)
  return { count: rows.length, syncedAt }
}

export type { WhatsappStatus }
