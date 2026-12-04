/** Regras do Abastecimento PIX — funções PURAS (servidor e navegador). */

export type PixCode = { ok: true; code: string; amount: number | null; merchant: string } | { ok: false; error: string }

/** CRC16/CCITT-FALSE (últimos 4 caracteres do Pix copia e cola). */
export function crc16(s: string): string {
  let crc = 0xffff
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

function tlv(s: string): Map<string, string> | null {
  const out = new Map<string, string>()
  let i = 0
  while (i < s.length) {
    const id = s.slice(i, i + 2)
    const len = Number(s.slice(i + 2, i + 4))
    if (!/^\d{2}$/.test(id) || !Number.isInteger(len) || i + 4 + len > s.length) return null
    out.set(id, s.slice(i + 4, i + 4 + len))
    i += 4 + len
  }
  return out
}

/** Confere o Pix copia e cola inteiro: formato, dígito verificador, moeda e recebedor (Facebook). */
export function parsePix(raw: string): PixCode {
  const code = raw.replace(/[\r\n\t]/g, '').trim()
  if (code.length < 50 || code.length > 600) return { ok: false, error: 'O código Pix está incompleto.' }
  const crc = /6304([0-9A-Fa-f]{4})$/.exec(code)
  if (!crc || crc16(code.slice(0, -4)) !== crc[1]!.toUpperCase()) return { ok: false, error: 'O código Pix está incompleto ou foi alterado.' }
  const f = tlv(code)
  if (!f || f.get('00') !== '01') return { ok: false, error: 'O código Pix tem formato inválido.' }
  const isPix = Array.from(f.entries()).some(([id, v]) => Number(id) >= 26 && Number(id) <= 51 && tlv(v)?.get('00')?.toLowerCase() === 'br.gov.bcb.pix')
  if (!isPix || f.get('53') !== '986' || f.get('58') !== 'BR') return { ok: false, error: 'Este código não é um Pix em reais.' }
  const merchant = f.get('59') ?? ''
  // Recebedores do Pix da Meta: a própria Meta ou os parceiros oficiais de pagamento dela no Brasil (EBANX, dLocal).
  if (!/facebook|\bmeta\b|^dlocal\b|^ebanx\b/i.test(merchant.trim())) return { ok: false, error: `O recebedor deste Pix é "${merchant.slice(0, 40)}", e não o Facebook (nem a EBANX/dLocal).` }
  const a = f.get('54')
  const amount = a ? Number(a) : null
  if (amount !== null && !(amount > 0)) return { ok: false, error: 'O valor dentro do código Pix é inválido.' }
  return { ok: true, code, amount, merchant }
}

/** Dígitos do número da conta de anúncio ("act_123" ou "123" → "123"). */
export const accountDigits = (v: string): string => v.replace(/^act_/i, '').replace(/\D/g, '')

export type PixRule = { active: boolean; fixedAmount: number | null; targetDays: number; lowDays: number; dailyEnabled: boolean; dailyAmount: number | null }
export const DEFAULT_RULE: PixRule = { active: true, fixedAmount: null, targetDays: 7, lowDays: 3, dailyEnabled: false, dailyAmount: null }

export type Suggestion = { amount: number; daysLeft: number | null; due: boolean }

/** Valor sugerido: fixo, se cadastrado; senão completa `targetDays` de gasto, de 10 em 10 reais. */
export function suggest(rule: PixRule, acc: { balance: number; spend7d: number; prepaid: boolean; unbilled: number }): Suggestion {
  const daily = Math.max(0, acc.spend7d) / 7
  // Conta pós-paga marcada como Pix não tem saldo: o valor é o que está a pagar.
  if (!acc.prepaid) {
    const amount = rule.fixedAmount ?? Math.ceil(Math.max(0, acc.unbilled) / 10) * 10
    return { amount, daysLeft: null, due: rule.active && acc.unbilled > 0 }
  }
  const daysLeft = daily > 0 ? Math.max(0, acc.balance) / daily : null
  const need = Math.ceil(Math.max(0, daily * rule.targetDays - acc.balance) / 10) * 10
  return { amount: rule.fixedAmount ?? need, daysLeft, due: rule.active && daysLeft !== null && daysLeft <= rule.lowDays }
}

/** Bom dia até 11h59, Boa tarde até 17h59, Boa noite depois (São Paulo). */
export function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(now))
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

export const pixMessage = (template: string, now = new Date()): string => template.replaceAll('{saudacao}', greeting(now))

/** Sem validade informada, o Pix vale 24 h a partir da leitura (por segurança). */
export function pixExpiresAt(expiresAt: string | null, capturedAt: string | null): number {
  if (expiresAt) return Date.parse(expiresAt)
  return capturedAt ? Date.parse(capturedAt) + 86_400_000 : 0
}

export type Frozen = { external_account_id: string; client_id: string; group_jid: string; amount: number | string; pix_code: string | null; expires_at: string | null; captured_at: string | null }
export type Live = { external_account_id: string; client_id: string | null; group_jid: string | null; groupExists: boolean; groupOtherClients: number }

/** Última conferência antes de enviar: qualquer diferença bloqueia. null = pode enviar. */
export function blockReason(t: Frozen, live: Live | null, now = Date.now()): string | null {
  if (!live) return 'A conta de anúncio não existe mais.'
  if (live.external_account_id !== t.external_account_id) return 'O número da conta de anúncio mudou.'
  if (live.client_id !== t.client_id) return 'A conta foi ligada a outro cliente. Cancele e peça um Pix novo.'
  if (live.group_jid !== t.group_jid) return 'O grupo deste cliente mudou. Cancele e peça um Pix novo.'
  if (!live.groupExists) return 'O grupo não está mais na lista do WhatsApp. Sincronize os grupos em Relatórios.'
  if (live.groupOtherClients > 0) return 'Este grupo também está ligado a outro cliente. Corrija em Relatórios.'
  const p = parsePix(t.pix_code ?? '')
  if (!p.ok) return p.error
  if (p.amount !== null && Math.abs(p.amount - Number(t.amount)) > 0.004) return 'O valor do Pix é diferente do valor pedido.'
  if (pixExpiresAt(t.expires_at, t.captured_at) <= now) return 'Este Pix venceu. Cancele e gere outro na Meta.'
  return null
}
