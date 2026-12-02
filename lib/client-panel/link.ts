import { createHmac, timingSafeEqual } from 'node:crypto'
import { brand } from '@undercut/brand'

/** Link público do painel: /painel/<id sem hífens>.<HMAC>. O banco guarda só o id; dá para copiar de novo e cancelar. */
function sig(id: string): string | null {
  const key = process.env.META_TOKEN_KEY?.trim()
  return key ? createHmac('sha256', key).update(`painel-cliente:v1:${id}`).digest('base64url').slice(0, 32) : null
}

export function panelToken(id: string): string | null {
  const s = sig(id)
  return s ? `${id.replace(/-/g, '')}.${s}` : null
}

export function panelUrl(id: string): string | null {
  const t = panelToken(id)
  return t ? `${(process.env.NEXT_PUBLIC_APP_URL || brand.baseUrl).replace(/\/+$/, '')}/painel/${t}` : null
}

/** Token → id do link, se a assinatura bater. */
export function panelLinkId(token: string): string | null {
  const m = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})\.([A-Za-z0-9_-]{32})$/.exec(token)
  if (!m) return null
  const id = m.slice(1, 6).join('-')
  const want = sig(id)
  return want && timingSafeEqual(Buffer.from(m[6]!), Buffer.from(want)) ? id : null
}
