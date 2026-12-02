/** Datas do painel do cliente (puro). */
const ISO = /^\d{4}-\d{2}-\d{2}$/
export const MAX_DAYS = 366

export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000) + 1
const real = (d: unknown): d is string => typeof d === 'string' && ISO.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && shiftDay(d, 0) === d

export type PanelRange = { since: string; until: string; prevSince: string; prevUntil: string; days: number; invalid: boolean }

/** Período pedido na URL; sem período (ou inválido) = últimos 7 dias completos. Compara com o período anterior igual. */
export function panelRange(de: unknown, ate: unknown, today: string): PanelRange {
  const asked = de !== undefined || ate !== undefined
  const ok = real(de) && real(ate) && de <= ate && ate <= today && daysBetween(de, ate) <= MAX_DAYS
  const until = ok ? (ate as string) : shiftDay(today, -1)
  const since = ok ? (de as string) : shiftDay(today, -7)
  const days = daysBetween(since, until)
  return { since, until, days, prevSince: shiftDay(since, -days), prevUntil: shiftDay(since, -1), invalid: asked && !ok }
}
