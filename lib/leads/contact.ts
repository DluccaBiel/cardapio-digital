import { createHmac, timingSafeEqual } from 'node:crypto'
import { brand } from '@undercut/brand'

/**
 * Botões da ficha por pessoa: cada e-mail da equipe recebe links próprios (HMAC do lead + e-mail + canal).
 * O e-mail nunca vai na URL — o servidor descobre quem clicou comparando a assinatura com quem recebeu a ficha.
 */
export const CHANNELS = ['ligar', 'whatsapp', 'atendido'] as const
export type Channel = (typeof CHANNELS)[number]

export function contactSig(leadId: string, email: string, channel: Channel): string | null {
  const key = process.env.LEADS_MAIL_TOKEN?.trim()
  return key ? createHmac('sha256', key).update(`${leadId}:contato:${channel}:${email.trim().toLowerCase()}`).digest('hex').slice(0, 40) : null
}

/** Quem é o dono deste link, entre os e-mails que receberam a ficha (null = link inválido). */
export function contactOwner(leadId: string, recipients: string[], channel: Channel, sig: string): string | null {
  for (const email of recipients) {
    const want = contactSig(leadId, email, channel)
    if (want && sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return email
  }
  return null
}

export function contactUrl(leadId: string, email: string, channel: Channel): string | null {
  const sig = contactSig(leadId, email, channel)
  const base = (process.env.HUB_PUBLIC_URL?.trim() || brand.baseUrl).replace(/\/+$/, '')
  return sig ? `${base}/api/leads/${leadId}/contato?c=${channel}&s=${sig}` : null
}

/** E-mails que receberam a ficha (qualification.enviada_para). */
export function recipientsOf(q: Record<string, unknown> | null | undefined): string[] {
  const list = q?.enviada_para
  return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string') : []
}
