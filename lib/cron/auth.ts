import { timingSafeEqual } from 'node:crypto'

/** CRON_SECRET (agendador externo) ou CRON_TICK_SECRET (relógio/importador do seu PC). Só servidor. */
export function cronAuthorized(req: Request): boolean {
  const url = new URL(req.url)
  const given = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || req.headers.get('x-cron-secret') || url.searchParams.get('key') || '')
  return [process.env.CRON_SECRET, process.env.CRON_TICK_SECRET].some((s) => {
    const b = Buffer.from(s?.trim() ?? '')
    return b.length >= 16 && given.length === b.length && timingSafeEqual(given, b)
  })
}
