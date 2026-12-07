/**
 * Envio pela Vercel (sem robô): agendamentos de relatório vencidos, fila de relatórios nos grupos e
 * disparos para leads — tudo pela Evolution API. Chamado pelo cron (/api/cron/whatsapp) e pelas telas
 * abertas (whatsappTickAction). Toda reserva é atômica no banco, então chamadas simultâneas não duplicam.
 *
 * Proteções do número mantidas: mínimo de 20 s entre quaisquer duas mensagens nossas, janela de horário,
 * dias, limite diário, "digitando…", pausa após 5 falhas seguidas.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { DISPAROS_ENABLED } from '../features'
import { sendNextPix } from '../pix/send'
import { renderReportCard } from '../reports/card'
import type { ReportPayload } from '../reports/format'
import { runSchedule } from '../reports/run-schedule'
import * as evo from './evolution'
import { brVariants, canSendNow, nextDelayMs, renderMessage, spDayStartIso } from './schedule'

const MIN_GAP_MS = 20_000
const STALE_SENDING_MS = 10 * 60_000
const CAPTION_MAX = 1000

/**
 * Conectado? Se a sessão caiu (o celular continua com o aparelho vinculado), pede à Evolution para religar com a
 * sessão salva — sem QR — e espera até ~12 s. Se a Evolution devolver QR, o vínculo foi perdido: não envia.
 */
export async function ensureOpen(name: string): Promise<boolean> {
  if ((await evo.connectionState(name)) === 'open') return true
  const r = await evo.connect(name)
  if (r.state === 'open') return true
  for (let i = 0; i < 6; i++) {
    await sleep(2000)
    if ((await evo.connectionState(name)) === 'open') return true
  }
  return false
}

export type TickResult = { connected: boolean; schedules: number; sent: number; errors: string[] }

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** Última mensagem que NÓS enviamos (relatório ou disparo) — base do intervalo mínimo. */
async function lastSentAt(db: SupabaseClient, ws: string): Promise<number> {
  const [r, b, p] = await Promise.all([
    db.from('reports').select('sent_at').eq('workspace_id', ws).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(1),
    db.from('broadcast_recipients').select('sent_at').eq('workspace_id', ws).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(1),
    db.from('pix_topups').select('sent_at').eq('workspace_id', ws).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(1),
  ])
  const t = [r.data?.[0]?.sent_at, b.data?.[0]?.sent_at, p.data?.[0]?.sent_at].filter(Boolean).map((x) => Date.parse(x as string))
  return t.length ? Math.max(...t) : 0
}

async function pngBase64(payload: ReportPayload): Promise<string | null> {
  try {
    const img = await renderReportCard(payload)
    const buf = Buffer.from(await img.arrayBuffer())
    return buf.length ? buf.toString('base64') : null
  } catch {
    return null
  }
}

/** Um relatório da fila (o mais antigo vencido). true = enviou ou tentou. */
async function sendNextReport(db: SupabaseClient, ws: string, name: string): Promise<boolean> {
  // Preso em "enviando" (função caiu no meio): marca falha para não duplicar.
  await db
    .from('reports')
    .update({ status: 'falhou', error: 'Envio interrompido. Reenvie se não chegou no grupo.' })
    .eq('workspace_id', ws)
    .eq('status', 'enviando')
    .lt('updated_at', new Date(Date.now() - STALE_SENDING_MS).toISOString())

  const { data: next } = await db
    .from('reports')
    .select('id, title, message, group_jid, payload')
    .eq('workspace_id', ws)
    .eq('status', 'agendado')
    .lte('scheduled_at', new Date().toISOString())
    .order('scheduled_at')
    .limit(1)
  const r = next?.[0]
  if (!r) return false
  const { data: claimed } = await db.from('reports').update({ status: 'enviando', error: null }).eq('workspace_id', ws).eq('id', r.id).eq('status', 'agendado').select('id')
  if (!claimed?.length) return false

  try {
    if (!r.group_jid) throw new Error('Sem grupo do WhatsApp vinculado.')
    const message = String(r.message ?? '')
    const png = await pngBase64(r.payload as ReportPayload)
    // Legenda longa é cortada no WhatsApp: relatório completo vai como texto logo depois.
    if (png && message.length <= CAPTION_MAX) await evo.sendImage(name, r.group_jid, png, message)
    else {
      if (png) {
        await evo.sendImage(name, r.group_jid, png, message.split('\n')[0] ?? '')
        await sleep(2500 + Math.random() * 2500)
      }
      await evo.sendText(name, r.group_jid, message)
    }
    await db
      .from('reports')
      .update({ status: 'enviado', sent_at: new Date().toISOString(), error: png ? null : 'Enviado só o texto (imagem indisponível).' })
      .eq('workspace_id', ws)
      .eq('id', r.id)
  } catch (e) {
    await db
      .from('reports')
      .update({ status: 'falhou', error: (e instanceof Error ? e.message : 'falha no envio').slice(0, 300) })
      .eq('workspace_id', ws)
      .eq('id', r.id)
  }
  return true
}

type Campaign = {
  id: string
  name: string
  message: string
  status: string
  start_date: string
  days_of_week: number[]
  window_start: string
  window_end: string
  interval_min_seconds: number
  interval_max_seconds: number
  daily_limit: number
  total: number
  sent_count: number
  failed_count: number
  next_send_at: string | null
}

/** Uma mensagem de disparo (primeira campanha que pode enviar agora). true = enviou ou tentou. */
async function sendNextBroadcast(db: SupabaseClient, ws: string, name: string): Promise<boolean> {
  const now = new Date()
  const { data: campaigns } = await db
    .from('broadcast_campaigns')
    .select('id, name, message, status, start_date, days_of_week, window_start, window_end, interval_min_seconds, interval_max_seconds, daily_limit, total, sent_count, failed_count, next_send_at')
    .eq('workspace_id', ws)
    .in('status', ['agendada', 'enviando'])
    .order('created_at')
  for (const c of (campaigns ?? []) as Campaign[]) {
    if (!canSendNow(c, now)) continue

    const { count: sentToday } = await db
      .from('broadcast_recipients')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', ws)
      .eq('status', 'enviado')
      .gte('sent_at', spDayStartIso(now))
    if ((sentToday ?? 0) >= c.daily_limit) continue

    const { data: queue } = await db
      .from('broadcast_recipients')
      .select('id, lead_id, name, phone')
      .eq('workspace_id', ws)
      .eq('campaign_id', c.id)
      .eq('status', 'pendente')
      .order('created_at')
      .limit(1)
    const rec = queue?.[0]
    if (!rec) {
      await db.from('broadcast_campaigns').update({ status: 'concluida', next_send_at: null }).eq('workspace_id', ws).eq('id', c.id)
      continue
    }

    // Reserva atômica do próximo envio desta campanha (outra chamada simultânea perde e não duplica).
    const delay = nextDelayMs(c.interval_min_seconds, c.interval_max_seconds)
    const nextAt = new Date(Date.now() + delay).toISOString()
    let claim = db.from('broadcast_campaigns').update({ next_send_at: nextAt, ...(c.status === 'agendada' ? { status: 'enviando' } : {}) }).eq('workspace_id', ws).eq('id', c.id)
    claim = c.next_send_at ? claim.eq('next_send_at', c.next_send_at) : claim.is('next_send_at', null)
    const { data: won } = await claim.select('id')
    if (!won?.length) return false

    try {
      const jid = await evo.whatsappJid(name, brVariants(rec.phone))
      if (!jid) {
        await db.from('broadcast_recipients').update({ status: 'falhou', error: 'número sem WhatsApp' }).eq('workspace_id', ws).eq('id', rec.id)
        await db.from('broadcast_campaigns').update({ failed_count: c.failed_count + 1, next_send_at: new Date(Date.now() + 5_000).toISOString() }).eq('workspace_id', ws).eq('id', c.id)
        if (rec.lead_id) await db.from('prospect_leads').update({ status: 'invalido' }).eq('workspace_id', ws).eq('id', rec.lead_id)
        return true
      }
      await evo.sendTyping(name, jid, 2000 + Math.round(Math.random() * 3000))
      await sleep(2000 + Math.random() * 2000)
      await evo.sendText(name, jid, renderMessage(c.message, rec.name))

      const sentAt = new Date().toISOString()
      await db.from('broadcast_recipients').update({ status: 'enviado', sent_at: sentAt, error: null }).eq('workspace_id', ws).eq('id', rec.id)
      await db.from('broadcast_campaigns').update({ sent_count: c.sent_count + 1, last_error: null }).eq('workspace_id', ws).eq('id', c.id)
      if (rec.lead_id) {
        await db.from('prospect_leads').update({ status: 'contatado', last_contacted_at: sentAt }).eq('workspace_id', ws).eq('id', rec.lead_id).in('status', ['novo', 'na_fila'])
      }
    } catch (e) {
      const msg = (e instanceof Error ? e.message : 'falha no envio').slice(0, 200)
      await db.from('broadcast_recipients').update({ status: 'falhou', error: msg }).eq('workspace_id', ws).eq('id', rec.id)
      // 5 falhas seguidas (sem contar "sem WhatsApp") → pausa a campanha para proteger o número.
      const { data: last } = await db
        .from('broadcast_recipients')
        .select('status, error')
        .eq('workspace_id', ws)
        .eq('campaign_id', c.id)
        .in('status', ['enviado', 'falhou'])
        .order('updated_at', { ascending: false })
        .limit(5)
      const streak = (last ?? []).length === 5 && (last ?? []).every((x) => x.status === 'falhou' && x.error !== 'número sem WhatsApp')
      await db
        .from('broadcast_campaigns')
        .update({ failed_count: c.failed_count + 1, last_error: msg, ...(streak ? { status: 'pausada' } : {}) })
        .eq('workspace_id', ws)
        .eq('id', c.id)
    }
    return true
  }
  return false
}

/**
 * Um ciclo de trabalho do workspace: roda agendamentos vencidos e envia o que estiver na hora,
 * até `deadline` (ms epoch). Sem WhatsApp conectado, só gera a fila (nada é perdido).
 */
export async function whatsappTick(db: SupabaseClient, ws: string, deadline: number): Promise<TickResult> {
  const out: TickResult = { connected: false, schedules: 0, sent: 0, errors: [] }

  // 1) Agendamentos de relatório vencidos → fila
  const { data: due } = await db.from('report_schedules').select('id').eq('workspace_id', ws).eq('active', true).lte('next_run_at', new Date().toISOString()).limit(3)
  for (const s of due ?? []) {
    // O primeiro vencido sempre roda; os seguintes só se ainda houver tempo (os demais ficam para o próximo ciclo).
    if (out.schedules + out.errors.length > 0 && Date.now() > deadline) break
    const r = await runSchedule(db, ws, s.id as string, { type: 'system', id: null }).catch((e) => ({ action: 'error' as const, error: String(e?.message ?? e) }))
    if (r?.action === 'queued') out.schedules += 1
    if (r?.action === 'error') out.errors.push(r.error)
  }

  // 2) Envio (precisa do WhatsApp conectado)
  if (!evo.evolutionConfig()) return out
  const name = evo.instanceName(ws)
  try {
    out.connected = await ensureOpen(name)
  } catch (e) {
    out.errors.push(e instanceof Error ? e.message : 'Servidor do WhatsApp indisponível.')
    return out
  }
  if (!out.connected) return out

  let turn = 0
  while (Date.now() < deadline) {
    const wait = lastSentAt(db, ws).then((t) => t + MIN_GAP_MS - Date.now())
    const ms = await wait
    if (ms > 0) {
      if (Date.now() + ms + 10_000 > deadline) break
      await sleep(ms)
    }
    // Alterna relatórios e disparos para nenhum dos dois ficar parado (disparos só com o menu ativo).
    // Pix aprovado vai na frente.
    const pix = await sendNextPix(db, ws, name)
    if (pix === 'busy') break // outra rodada está enviando: respeita os 20 s entre mensagens
    const did = pix
      ? true
      : !DISPAROS_ENABLED
      ? await sendNextReport(db, ws, name)
      : turn % 2 === 0
        ? (await sendNextReport(db, ws, name)) || (await sendNextBroadcast(db, ws, name))
        : (await sendNextBroadcast(db, ws, name)) || (await sendNextReport(db, ws, name))
    turn += 1
    if (!did) break
    out.sent += 1
  }
  return out
}
