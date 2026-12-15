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

/** `days`: dias da semana do pedido automático (0 = domingo … 6 = sábado); null = todos os dias. */
export type PixRule = { active: boolean; fixedAmount: number | null; targetDays: number; lowDays: number; dailyEnabled: boolean; dailyAmount: number | null; days: number[] | null }
export const DEFAULT_RULE: PixRule = { active: true, fixedAmount: null, targetDays: 7, lowDays: 3, dailyEnabled: false, dailyAmount: null, days: null }

export const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const
/** Hora (São Paulo) a partir da qual o pedido automático do dia é criado. */
export const AUTO_HOUR = 7

/** Dia da semana (0–6) e hora em São Paulo. */
export function spWeekdayHour(now = new Date()): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun'
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd), hour: Number(parts.find((p) => p.type === 'hour')?.value ?? 0) }
}

/** Valor do pedido automático: o valor próprio dele ou, se vazio, o valor fixo. */
export const autoAmount = (r: PixRule): number | null => r.dailyAmount ?? r.fixedAmount

/** O pedido automático deve sair hoje? (ligado, dia marcado, a partir de AUTO_HOUR em São Paulo). Independe do aviso de saldo. */
export function autoDueToday(r: PixRule, now = new Date()): boolean {
  if (!r.dailyEnabled || !autoAmount(r)) return false
  const { weekday, hour } = spWeekdayHour(now)
  return hour >= AUTO_HOUR && (!r.days || r.days.includes(weekday))
}

/** "Seg, Ter" · "Todo dia" · "Seg a Sex". */
export function daysText(days: number[] | null): string {
  if (!days || days.length === 7) return 'Todo dia'
  const d = [...days].sort((a, b) => a - b)
  if (d.join() === '1,2,3,4,5') return 'Seg a Sex'
  return d.map((x) => WEEKDAYS[x]).join(', ')
}

/** zerada = pré-paga sem saldo · baixo = acaba em até `lowDays` · ok = em dia · pos = pós-paga. */
export type PixLevel = 'zerada' | 'baixo' | 'ok' | 'pos'
export type Suggestion = { amount: number; daysLeft: number | null; due: boolean; level: PixLevel }

/** Saldo abaixo disto conta como zerado (centavos que sobram não seguram anúncio). */
export const ZERO_BALANCE = 1

/**
 * Valor sugerido: fixo, se cadastrado; senão completa `targetDays` de gasto, de 10 em 10 reais.
 * Conta zerada para de gastar (gasto de 7 dias = 0): aí a referência é o gasto do mês ou o último Pix enviado.
 */
export function suggest(rule: PixRule, acc: { balance: number; spend7d: number; prepaid: boolean; unbilled: number; spendMonth?: number; lastAmount?: number | null }): Suggestion {
  const daily = Math.max(0, acc.spend7d) / 7
  // Conta pós-paga marcada como Pix não tem saldo: o valor é o que está a pagar.
  if (!acc.prepaid) {
    const amount = rule.fixedAmount ?? Math.ceil(Math.max(0, acc.unbilled) / 10) * 10
    return { amount, daysLeft: null, due: rule.active && acc.unbilled > 0, level: 'pos' }
  }
  const round10 = (n: number) => Math.ceil(Math.max(0, n) / 10) * 10
  if (acc.balance < ZERO_BALANCE) {
    const ref = daily > 0 ? daily : Math.max(0, acc.spendMonth ?? 0) / 30
    const amount = rule.fixedAmount ?? (ref > 0 ? round10(ref * rule.targetDays - Math.max(0, acc.balance)) : round10(acc.lastAmount ?? 0))
    return { amount, daysLeft: 0, due: rule.active, level: 'zerada' }
  }
  const daysLeft = daily > 0 ? acc.balance / daily : null
  const due = rule.active && daysLeft !== null && daysLeft <= rule.lowDays
  return { amount: rule.fixedAmount ?? round10(daily * rule.targetDays - acc.balance), daysLeft, due, level: due ? 'baixo' : 'ok' }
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
