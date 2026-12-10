import { audit } from '../audit'
import { createAdminClient } from '../supabaseAdmin'
import { capiConfig, refusedTracking, sendCrmEvents, type ClientHints, type CrmLead } from './meta-crm'

/**
 * Lê o lead com service role (só servidor), manda os eventos para a Meta e registra ok/erro no audit_log
 * (action 'ad_lead.meta_crm', só nomes de eventos — nada pessoal). Desligado sem META_CAPI_* = não faz nada.
 */
export async function pushLeadToMeta(workspaceId: string, leadId: string, events: string[], hints: ClientHints = {}): Promise<void> {
  if (!capiConfig() || !events.length) return
  const db = createAdminClient()
  const { data } = await db
    .from('ad_leads')
    .select('id, name, phone, city, level, score, utm, page, created_at')
    .eq('workspace_id', workspaceId)
    .eq('id', leadId)
    .maybeSingle()
  if (!data) return
  if (refusedTracking((data as CrmLead).utm)) return // recusou os cookies na LP: respeita a escolha
  const r = await sendCrmEvents(data as CrmLead, events, hints)
  if (r.ok === 'off') return
  await audit({
    workspaceId,
    actorType: 'system',
    actorId: null,
    action: 'ad_lead.meta_crm',
    entityType: 'ad_lead',
    entityId: leadId,
    metadata: r.ok ? { ok: true, events: r.events } : { ok: false, events: r.events, error: r.error },
  })
}

export type MetaCrmStatus = { on: boolean; test: boolean; sent7d: number; failed7d: number; lastError: string | null; lastAt: string | null }

/** Resumo para o painel (últimos 7 dias). */
export async function metaCrmStatus(workspaceId: string): Promise<MetaCrmStatus> {
  const cfg = capiConfig()
  const base: MetaCrmStatus = { on: Boolean(cfg), test: Boolean(cfg?.testCode), sent7d: 0, failed7d: 0, lastError: null, lastAt: null }
  if (!cfg) return base
  const { data } = await createAdminClient()
    .from('audit_log')
    .select('metadata, created_at')
    .eq('workspace_id', workspaceId)
    .eq('action', 'ad_lead.meta_crm')
    .gte('created_at', new Date(Date.now() - 7 * 86_400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(500)
  for (const row of (data ?? []) as { metadata: { ok?: boolean; events?: string[]; error?: string }; created_at: string }[]) {
    const n = row.metadata?.events?.length ?? 0
    if (row.metadata?.ok) base.sent7d += n
    else {
      base.failed7d += n
      if (!base.lastError) base.lastError = row.metadata?.error ?? 'erro'
    }
    if (!base.lastAt) base.lastAt = row.created_at
  }
  return base
}
