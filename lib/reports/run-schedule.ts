/**
 * Execução de um agendamento de relatórios vencido: reserva o horário (atômico), consulta a Meta e coloca
 * os relatórios na fila com horários escalonados. Usado pelo cron/tick do WhatsApp e por POST /api/v1/reports/run.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { audit } from '../audit'
import { DEFAULT_SHOW, nextRunAt, PERIOD_KEYS, type PeriodKey, type Show } from './format'
import { generateAndQueue, type TargetRow } from './generate'

/** Passou disso do horário marcado → não dispara (evita enviar na terça ou depois do meio-dia). */
const MAX_LATE_MS = 3 * 3_600_000
/** Se a geração falhar, tenta de novo daqui a pouco (dentro da janela acima). */
const RETRY_MS = 10 * 60_000

export type RunResult =
  | { action: 'skip'; reason: string; next_run_at?: string | null }
  | { action: 'queued'; queued: number; errors: string[]; next_run_at: string | null }
  | { action: 'error'; error: string }

export async function runSchedule(
  db: SupabaseClient,
  ws: string,
  scheduleId: string,
  actor: { type: 'api_key' | 'system'; id: string | null },
): Promise<RunResult | null> {
  const { data: s } = await db
    .from('report_schedules')
    .select('id, name, active, days_of_week, send_time, period_key, compare, target_ids, interval_min_seconds, interval_max_seconds, next_run_at')
    .eq('workspace_id', ws)
    .eq('id', scheduleId)
    .maybeSingle()
  if (!s) return null
  if (!s.active || !s.next_run_at || Date.parse(s.next_run_at) > Date.now()) return { action: 'skip', reason: 'não está na hora' }

  // Perdeu a janela (servidor fora do ar): não envia fora de hora, só reagenda e avisa.
  const lateMs = Date.now() - Date.parse(s.next_run_at)
  if (lateMs > MAX_LATE_MS) {
    const skipTo = nextRunAt(s.days_of_week as number[], s.send_time as string, new Date())
    const { data: moved } = await db
      .from('report_schedules')
      .update({
        next_run_at: skipTo,
        last_error: `Horário perdido (${new Date(s.next_run_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}): nada verificou a fila nesse horário. Reagendado para a próxima data; use "Enviar agora" se precisar.`,
      })
      .eq('workspace_id', ws)
      .eq('id', s.id)
      .eq('next_run_at', s.next_run_at)
      .select('id')
    return { action: 'skip', reason: moved?.length ? 'horário perdido' : 'já executado', next_run_at: skipTo }
  }

  // Reserva: só uma execução por horário, mesmo com duas chamadas ao mesmo tempo.
  const next = nextRunAt(s.days_of_week as number[], s.send_time as string, new Date(Math.max(Date.now(), Date.parse(s.next_run_at)) + 60_000))
  const { data: claimed } = await db
    .from('report_schedules')
    .update({ next_run_at: next, last_run_at: new Date().toISOString() })
    .eq('workspace_id', ws)
    .eq('id', s.id)
    .eq('next_run_at', s.next_run_at)
    .select('id')
  if (!claimed?.length) return { action: 'skip', reason: 'já executado' }

  const [{ data: targets }, { data: settings }, { data: wsRow }] = await Promise.all([
    db.from('report_targets').select('id, ad_account_id, group_jid, group_name, campaign_mode, campaign_ids').eq('workspace_id', ws).in('id', s.target_ids as string[]),
    db.from('report_settings').select('blocks').eq('workspace_id', ws).maybeSingle(),
    db.from('workspaces').select('name').eq('id', ws).maybeSingle(),
  ])
  const show: Show = { ...DEFAULT_SHOW, ...((settings?.blocks as Partial<Show> | null) ?? {}) }
  const period = (PERIOD_KEYS as readonly string[]).includes(s.period_key) ? (s.period_key as PeriodKey) : 'last'

  let result: { queued: number; errors: string[] }
  try {
    result = await generateAndQueue({
      db,
      workspaceId: ws,
      workspaceName: wsRow?.name ?? '',
      targets: (targets ?? []) as TargetRow[],
      period,
      compare: Boolean(s.compare),
      show,
      intervalMin: s.interval_min_seconds,
      intervalMax: s.interval_max_seconds,
      scheduleId: s.id,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : 'falha ao gerar'
    // Devolve a execução (dentro da janela de 3 h): sem isso a semana inteira se perdia por uma falha passageira.
    const retryAt = Date.now() + RETRY_MS
    const canRetry = retryAt - Date.parse(s.next_run_at) < MAX_LATE_MS
    await db
      .from('report_schedules')
      .update(
        canRetry
          ? { last_error: `${msg} — tentando de novo em 10 min.`.slice(0, 500), next_run_at: new Date(retryAt).toISOString() }
          : { last_error: `${msg} — não deu para enviar nesta semana; próxima data mantida.`.slice(0, 500) },
      )
      .eq('workspace_id', ws)
      .eq('id', s.id)
      .eq('next_run_at', next)
    return { action: 'error', error: msg }
  }
  if ((targets ?? []).length < (s.target_ids as string[]).length) result.errors.push('Algumas contas do agendamento não têm mais configuração.')
  await db.from('report_schedules').update({ last_error: result.errors.length ? result.errors.join(' · ').slice(0, 500) : null }).eq('workspace_id', ws).eq('id', s.id)
  await audit({ workspaceId: ws, actorType: actor.type === 'api_key' ? 'api_key' : 'system', actorId: actor.id, action: 'reports.schedule_run', entityType: 'report_schedule', entityId: s.id })
  return { action: 'queued', queued: result.queued, errors: result.errors, next_run_at: next }
}
