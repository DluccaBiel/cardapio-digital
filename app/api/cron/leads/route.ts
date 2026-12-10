import { cronAuthorized } from '@/lib/cron/auth'
import { leadsTick } from '@/lib/leads/queue'
import { retryUndelivered } from '@/lib/leads/ad-leads-send'
import { createAdminClient } from '@/lib/supabaseAdmin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET/POST /api/cron/leads — só o Radar de leads (rápido). Chamado a cada 5 min pelo gatilho do Apps Script
 * "Undercut — Fichas de leads" (servidor do Google, grátis, sempre ligado). Janela, limite diário e intervalo
 * entre fichas são decididos em leadsTick; fora da hora responde na hora sem enviar nada.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return new Response('unauthorized', { status: 401 })
  const db = createAdminClient()
  const { data } = await db.from('sdr_settings').select('workspace_id').eq('radar_enabled', true)
  const leads: Record<string, { sent: number; sourced: number; note: string | null }> = {}
  for (const { workspace_id: ws } of data ?? []) {
    try {
      leads[String(ws).slice(0, 8)] = await leadsTick(db, ws as string)
    } catch (e) {
      console.error('[cron/leads] falha no workspace', String(ws).slice(0, 8), e instanceof Error ? e.message : 'erro')
    }
  }
  // Leads dos anúncios que não chegaram ao grupo: este relógio (Google, a cada 5 min) não depende do PC.
  let adLeads: { sent: number; failed: number; pending: number } | null = null
  try {
    adLeads = await retryUndelivered(db)
  } catch (e) {
    console.error('[cron/leads] reenvio de leads falhou', e instanceof Error ? e.message : 'erro')
  }
  return Response.json({ ok: true, leads, adLeads })
}

export const GET = handle
export const POST = handle
