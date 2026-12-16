import { cronAuthorized as authorized } from '@/lib/cron/auth'
import { createAdminClient } from '@/lib/supabaseAdmin'
import { leadsTick } from '@/lib/leads/queue'
import { retryUndelivered } from '@/lib/leads/ad-leads-send'
import { whatsappTick } from '@/lib/whatsapp/dispatch'
import { pendingActivation } from '@/lib/whatsapp/activate'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Tempo de trabalho por chamada (deixa folga para o limite da função). */
const BUDGET_MS = 50_000

/**
 * GET/POST /api/cron/whatsapp — ciclo de envio sem robô: agendamentos de relatório vencidos, fila dos
 * grupos e disparos (Evolution API). Chamar a cada 1 min por um agendador externo (ex.: cron-job.org) com
 * `Authorization: Bearer $CRON_SECRET` — o plano gratuito da Vercel só roda cron 1×/dia.
 */
async function handle(req: Request) {
  if (!authorized(req)) return new Response('unauthorized', { status: 401 })
  const deadline = Date.now() + BUDGET_MS
  const db = createAdminClient()
  // Botão "Ativar WhatsApp": o vigia do PC lê este campo e religa Docker/Evolution/túnel (só data/hora, nada sensível).
  const activateRequestedAt = await pendingActivation(db).catch(() => null)

  // Workspaces com WhatsApp em uso ou com agendamento ativo.
  const [{ data: sessions }, { data: schedules }] = await Promise.all([
    db.from('whatsapp_sessions').select('workspace_id').eq('desired_state', 'connected'),
    db.from('report_schedules').select('workspace_id').eq('active', true).lte('next_run_at', new Date().toISOString()),
  ])
  const ids = Array.from(new Set([...(sessions ?? []), ...(schedules ?? [])].map((r) => r.workspace_id as string)))

  const results: Record<string, { sent: number; schedules: number; connected: boolean; errors: number }> = {}
  for (const ws of ids) {
    if (Date.now() > deadline - 5_000) break
    const share = Math.max(10_000, Math.floor((deadline - Date.now()) / Math.max(1, ids.length - Object.keys(results).length)))
    try {
      const r = await whatsappTick(db, ws, Math.min(deadline, Date.now() + share))
      results[ws.slice(0, 8)] = { sent: r.sent, schedules: r.schedules, connected: r.connected, errors: r.errors.length }
    } catch (e) {
      console.error('[cron/whatsapp] falha no workspace', ws.slice(0, 8), e instanceof Error ? e.message : 'erro') // sem dados sensíveis
    }
  }
  // Leads dos anúncios que não chegaram ao grupo (WhatsApp estava fora): reenvia primeiro, é o mais urgente.
  let adLeads: { sent: number; failed: number; pending: number } | null = null
  try {
    adLeads = await retryUndelivered(db)
  } catch (e) {
    console.error('[cron/whatsapp] reenvio de leads falhou', e instanceof Error ? e.message : 'erro')
  }
  // Prospecção: uma ficha de lead por vez (janela/limite/intervalo ficam em leadsTick).
  const leads: Record<string, { sent: number; sourced: number; note: string | null }> = {}
  const { data: prospecting } = await db.from('sdr_settings').select('workspace_id').eq('radar_enabled', true)
  for (const { workspace_id: ws } of prospecting ?? []) {
    if (Date.now() > deadline - 8_000) break
    try {
      leads[String(ws).slice(0, 8)] = await leadsTick(db, ws as string)
    } catch (e) {
      console.error('[cron/leads] falha no workspace', String(ws).slice(0, 8), e instanceof Error ? e.message : 'erro')
    }
  }
  return Response.json({ ok: true, activateRequestedAt, workspaces: ids.length, results, leads, adLeads })
}

export const GET = handle
export const POST = handle
