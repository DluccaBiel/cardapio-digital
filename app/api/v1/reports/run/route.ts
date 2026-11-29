import { z } from 'zod'
import { authenticate, isResponse } from '@/lib/api/auth'
import { err, ok, preflight, readJson } from '@/lib/api/http'
import { runSchedule } from '@/lib/reports/run-schedule'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
export const OPTIONS = preflight

const body = z.object({ schedule_id: z.string().uuid() })

/**
 * POST /api/v1/reports/run — executa um agendamento vencido (next_run_at <= agora): reserva o horário,
 * consulta a Meta de cada conta e coloca os relatórios na fila com horários escalonados.
 * Escopo relatorios:escrever. O envio em si sai pelo cron do WhatsApp (Evolution API).
 */
export async function POST(req: Request) {
  const auth = await authenticate(req, 'relatorios:escrever')
  if (isResponse(auth)) return auth
  const parsed = body.safeParse(await readJson(req))
  if (!parsed.success) return err(req, 'validation_failed', 'schedule_id inválido.')

  const r = await runSchedule(auth.ctx.db, auth.workspaceId, parsed.data.schedule_id, { type: 'api_key', id: auth.keyId })
  if (!r) return err(req, 'not_found', 'Agendamento não encontrado.')
  if (r.action === 'error') return err(req, 'internal', r.error)
  return ok(req, r)
}
