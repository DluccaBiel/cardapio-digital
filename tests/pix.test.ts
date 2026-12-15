import { describe, expect, it } from 'vitest'
import { accountDigits, autoAmount, autoDueToday, blockReason, crc16, daysText, DEFAULT_RULE, greeting, parsePix, pixMessage, suggest } from '../lib/pix/rules'

const f = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v
const code = (o: { merchant?: string; amount?: string; loc?: string } = {}) => {
  const s =
    f('00', '01') + f('01', '12') + f('26', f('00', 'br.gov.bcb.pix') + f('25', o.loc ?? 'pix.exemplo.com/qr/v2/ABC123')) + f('52', '0000') + f('53', '986') + (o.amount ? f('54', o.amount) : '') + f('58', 'BR') + f('59', o.merchant ?? 'Facebook Servicos Online') + f('60', 'SAO PAULO') + f('62', f('05', '***')) + '6304'
  return s + crc16(s)
}
const live = { external_account_id: 'act_1', client_id: 'c', group_jid: 'g', groupExists: true, groupOtherClients: 0 }
const now = Date.parse('2026-12-03T15:00:00Z')
const topup = (o = {}) => ({ external_account_id: 'act_1', client_id: 'c', group_jid: 'g', amount: 60, pix_code: code(), expires_at: null, captured_at: '2026-12-03T14:00:00Z', ...o })

describe('código Pix', () => {
  it('CRC conhecido', () => expect(crc16('123456789')).toBe('29B1'))
  it('aceita o da Meta e recusa o resto', () => {
    expect(parsePix(` ${code()}\n`)).toMatchObject({ ok: true, amount: null })
    expect(parsePix(code({ amount: '60.00' }))).toMatchObject({ ok: true, amount: 60 })
    expect(parsePix(code().replace('ABC123', 'ABC124'))).toMatchObject({ ok: false })
    expect(parsePix(code().slice(0, -3))).toMatchObject({ ok: false })
    expect(parsePix(code({ merchant: 'Fulano de Tal' }))).toMatchObject({ ok: false, error: expect.stringContaining('Fulano') })
    expect(parsePix(code({ merchant: 'DLOCAL' }))).toMatchObject({ ok: true, merchant: 'DLOCAL' })
    expect(parsePix(code({ merchant: 'EBANX LTDA' }))).toMatchObject({ ok: true })
    expect(parsePix(code({ merchant: 'Loja DLOCALIZADA' }))).toMatchObject({ ok: false })
  })
})

describe('travas antes do envio', () => {
  it('tudo igual: pode enviar', () => expect(blockReason(topup(), live, now)).toBeNull())
  it.each([
    ['conta', topup(), { ...live, external_account_id: 'act_2' }],
    ['cliente', topup(), { ...live, client_id: 'outro' }],
    ['grupo trocado', topup(), { ...live, group_jid: 'x' }],
    ['grupo sumiu', topup(), { ...live, groupExists: false }],
    ['grupo de dois clientes', topup(), { ...live, groupOtherClients: 1 }],
    ['valor', topup({ pix_code: code({ amount: '61.00' }) }), live],
    ['vencido', topup({ expires_at: '2026-12-03T14:59:00Z' }), live],
    ['sem validade há 24 h', topup({ captured_at: '2026-12-02T14:00:00Z' }), live],
    ['sem código', topup({ pix_code: null }), live],
    ['conta apagada', topup(), null],
  ])('bloqueia: %s', (_n, t, l) => expect(blockReason(t as never, l as never, now)).toBeTruthy())
})

describe('valor sugerido e mensagem', () => {
  const acc = { balance: 40, spend7d: 140, prepaid: true, unbilled: 0 }
  it('completa 7 dias, de 10 em 10, e avisa com 3 dias', () => {
    expect(suggest(DEFAULT_RULE, acc)).toEqual({ amount: 100, daysLeft: 2, due: true, level: 'baixo' })
    expect(suggest(DEFAULT_RULE, { ...acc, balance: 45 }).amount).toBe(100)
    expect(suggest({ ...DEFAULT_RULE, fixedAmount: 60 }, acc).amount).toBe(60)
    expect(suggest(DEFAULT_RULE, { ...acc, balance: 500 })).toMatchObject({ amount: 0, due: false })
    expect(suggest({ ...DEFAULT_RULE, active: false }, acc).due).toBe(false)
    expect(suggest(DEFAULT_RULE, { balance: 0, spend7d: 70, prepaid: false, unbilled: 33 })).toEqual({ amount: 40, daysLeft: null, due: true, level: 'pos' })
    // Zerada: a conta para de gastar (7 dias = 0). Referência = gasto do mês; sem ele, o último Pix enviado.
    expect(suggest(DEFAULT_RULE, { balance: 0, spend7d: 0, prepaid: true, unbilled: 0, spendMonth: 900 })).toMatchObject({ level: 'zerada', due: true, daysLeft: 0, amount: Math.ceil((900 / 30) * DEFAULT_RULE.targetDays / 10) * 10 })
    expect(suggest(DEFAULT_RULE, { balance: 0, spend7d: 0, prepaid: true, unbilled: 0, lastAmount: 150 })).toMatchObject({ level: 'zerada', amount: 150 })
    expect(suggest(DEFAULT_RULE, { balance: 0.4, spend7d: 0, prepaid: true, unbilled: 0 })).toMatchObject({ level: 'zerada', amount: 0 })
    expect(suggest({ ...DEFAULT_RULE, fixedAmount: 300 }, { balance: 0, spend7d: 0, prepaid: true, unbilled: 0 })).toMatchObject({ level: 'zerada', amount: 300 })
    expect(suggest(DEFAULT_RULE, { ...acc, balance: 500 }).level).toBe('ok')
  })
  it('saudação no horário de São Paulo', () => {
    expect(greeting(new Date('2026-12-03T14:59:00Z'))).toBe('Bom dia')
    expect(greeting(new Date('2026-12-03T15:00:00Z'))).toBe('Boa tarde')
    expect(greeting(new Date('2026-12-03T21:00:00Z'))).toBe('Boa noite')
    expect(pixMessage('{saudacao} Time, segue nosso abastecimento de PIX 🚀', new Date('2026-12-03T15:21:00Z'))).toBe('Boa tarde Time, segue nosso abastecimento de PIX 🚀')
  })
  it('número da conta', () => expect(accountDigits('act_802283580696061')).toBe('802283580696061'))
})

describe('pedido automático por dia da semana', () => {
  // 2026-12-07 é segunda; 10h UTC = 7h em São Paulo.
  const seg7h = new Date('2026-12-07T10:00:00Z')
  const seg6h = new Date('2026-12-07T09:59:00Z')
  const qui = new Date('2026-12-10T15:00:00Z')
  const rule = { ...DEFAULT_RULE, dailyEnabled: true, dailyAmount: 300, days: [1, 2] }
  it('só nos dias marcados e a partir das 7h', () => {
    expect(autoDueToday(rule, seg7h)).toBe(true)
    expect(autoDueToday(rule, seg6h)).toBe(false)
    expect(autoDueToday(rule, qui)).toBe(false)
    expect(autoDueToday({ ...rule, days: [4, 5] }, qui)).toBe(true)
    expect(autoDueToday({ ...rule, days: null }, qui)).toBe(true)
  })
  it('desligado ou sem valor não pede; aviso de saldo desligado não impede', () => {
    expect(autoDueToday({ ...rule, dailyEnabled: false }, seg7h)).toBe(false)
    expect(autoDueToday({ ...rule, dailyAmount: null }, seg7h)).toBe(false)
    expect(autoDueToday({ ...rule, dailyAmount: null, fixedAmount: 250 }, seg7h)).toBe(true)
    expect(autoDueToday({ ...rule, active: false }, seg7h)).toBe(true)
  })
  it('valor e texto', () => {
    expect(autoAmount({ ...rule, dailyAmount: null, fixedAmount: 250 })).toBe(250)
    expect(autoAmount(rule)).toBe(300)
    expect(daysText([2, 1])).toBe('Seg, Ter')
    expect(daysText([1, 2, 3, 4, 5])).toBe('Seg a Sex')
    expect(daysText(null)).toBe('Todo dia')
  })
})
