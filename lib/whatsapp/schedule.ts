/**
 * Regras puras de envio (portadas de apps/whatsapp-worker/src/schedule.mjs) — horário em America/Sao_Paulo
 * (UTC-03:00, sem horário de verão desde 2019).
 */

const FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
})
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Data (YYYY-MM-DD), hora (HH:MM) e dia da semana (0=domingo) em São Paulo. */
export function spParts(now = new Date()) {
  const p = Object.fromEntries(FMT.formatToParts(now).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, dow: DOW[p.weekday] ?? 0 }
}

/** Início do dia de hoje em São Paulo (ISO) — base do limite diário. */
export function spDayStartIso(now = new Date()) {
  return new Date(`${spParts(now).date}T00:00:00-03:00`).toISOString()
}

export type CampaignWindow = {
  status: string
  start_date: string
  days_of_week: number[]
  window_start: string
  window_end: string
  next_send_at: string | null
}

/** A campanha pode enviar agora? (status, data inicial, dia da semana, janela de horário e intervalo). */
export function canSendNow(c: CampaignWindow, now = new Date()) {
  if (c.status !== 'agendada' && c.status !== 'enviando') return false
  const p = spParts(now)
  if (c.start_date > p.date) return false
  if (!c.days_of_week.includes(p.dow)) return false
  const start = String(c.window_start).slice(0, 5)
  const end = String(c.window_end).slice(0, 5)
  if (p.time < start || p.time >= end) return false
  if (c.next_send_at && Date.parse(c.next_send_at) > now.getTime()) return false
  return true
}

/** Intervalo aleatório entre min e max segundos (em ms), nunca abaixo de 20 s. */
export function nextDelayMs(minSeconds: number, maxSeconds: number, rnd = Math.random) {
  const min = Math.max(20, minSeconds)
  const max = Math.max(min, maxSeconds)
  return Math.round((min + rnd() * (max - min)) * 1000)
}

export function renderMessage(template: string, name: string | null | undefined) {
  const first = String(name ?? '').trim()
  return String(template).replace(/\{nome\}/gi, first || 'tudo bem')
}

/** "SAIR", "parar", "stop"... → pedido de descadastro (LGPD). */
export function isOptOut(text: string | null | undefined) {
  return /^\s*(sair|parar|pare|stop|cancelar|descadastrar|remover)\s*[.!]*\s*$/i.test(String(text ?? ''))
}

/** Celular BR com e sem o nono dígito (o WhatsApp às vezes registra sem). */
export function brVariants(phone: string) {
  const d = String(phone).replace(/\D/g, '')
  const out = [d]
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') out.push(d.slice(0, 4) + d.slice(5))
  else if (d.startsWith('55') && d.length === 12 && /[6-9]/.test(d[4] ?? '')) out.push(`${d.slice(0, 4)}9${d.slice(4)}`)
  return out
}
