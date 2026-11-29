import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabaseAdmin'
import { whatsappTick } from '@/lib/whatsapp/dispatch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Tempo de trabalho por chamada (deixa folga para o limite da função). */
const BUDGET_MS = 50_000

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false
  const url = new URL(req.url)
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || req.headers.get('x-cron-secret') || url.searchParams.get('key') || ''
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * GET/POST /api/cron/whatsapp — ciclo de envio sem robô: agendamentos de relatório vencidos, fila dos
 * grupos e disparos (Evolution API). Chamar a cada 1 min por um agendador externo (ex.: cron-job.org) com
 * `Authorization: Bearer $CRON_SECRET` — o plano gratuito da Vercel só roda cron 1×/dia.
 */
async function handle(req: Request) {
  if (!authorized(req)) return new Response('unauthorized', { status: 401 })
  const deadline = Date.now() + BUDGET_MS
  const db = createAdminClient()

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
  return Response.json({ ok: true, workspaces: ids.length, results })
}

export const GET = handle
export const POST = handle
