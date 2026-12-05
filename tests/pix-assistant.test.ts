import { describe, expect, it } from 'vitest'
import { extensionOnline, pixInsights, type AssistInput } from '../lib/pix/assistant'

const now = Date.parse('2026-12-05T15:00:00Z')
const base: AssistInput = { now, extensionSeenAt: null, whatsappOk: true, stale: false, accounts: [], waiting: [], ready: [], sending: 0, failed: 0 }
const acc = (o = {}) => ({ clientName: 'Rosa', due: true, daysLeft: 2, amount: 100, problem: null, busy: false, ...o })

describe('assistente do Abastecimento PIX', () => {
  it('tudo em dia', () => expect(pixInsights(base)).toEqual([{ tone: 'ok', text: expect.stringContaining('Tudo em dia') }]))
  it('extensão ativa só com uso nos últimos 5 min', () => {
    expect(extensionOnline('2026-12-05T14:57:00Z', now)).toBe(true)
    expect(extensionOnline('2026-12-05T14:50:00Z', now)).toBe(false)
    expect(extensionOnline(null, now)).toBe(false)
  })
  it('WhatsApp desconectado com Pix pronto vem primeiro', () => {
    const r = pixInsights({ ...base, whatsappOk: false, ready: [{ clientName: 'Rosa', expiresAt: null }], failed: 1 })
    expect(r[0]).toMatchObject({ tone: 'danger', action: 'whatsapp' })
    expect(r[1]).toMatchObject({ tone: 'danger', action: 'failed' })
  })
  it('pedido parado sem extensão sugere o celular', () => {
    const r = pixInsights({ ...base, extensionSeenAt: '2026-12-05T13:00:00Z', waiting: [{ clientName: 'Rosa', createdAt: '2026-12-05T14:30:00Z' }] })
    expect(r[0]).toMatchObject({ tone: 'warn', action: 'mobile', text: expect.stringContaining('celular') })
    const on = pixInsights({ ...base, extensionSeenAt: '2026-12-05T14:59:00Z', waiting: [{ clientName: 'Rosa', createdAt: '2026-12-05T14:30:00Z' }] })
    expect(on[0]).toMatchObject({ tone: 'info', text: expect.stringContaining('30 min') })
  })
  it('contas sem pedido: soma o sugerido e avisa quem acaba hoje; ignora com pedido ou problema', () => {
    const r = pixInsights({ ...base, accounts: [acc(), acc({ clientName: 'Pingo', daysLeft: 0.4, amount: 50 }), acc({ busy: true }), acc({ clientName: 'X', problem: 'sem grupo' })] })
    expect(r[0]).toMatchObject({ tone: 'warn', action: 'request', text: expect.stringMatching(/2 conta.*Pingo acaba hoje.*R\$\s?150,00/) })
    expect(r.at(-1)).toMatchObject({ action: 'accounts', text: expect.stringContaining('X') })
  })
  it('Pix vencendo em menos de 24 h', () => {
    const r = pixInsights({ ...base, ready: [{ clientName: 'Rosa', expiresAt: '2026-12-06T10:00:00Z' }, { clientName: 'Pingo', expiresAt: '2026-12-09T10:00:00Z' }] })
    expect(r[0]).toMatchObject({ tone: 'warn', text: expect.stringContaining('Rosa') })
    expect(r[0].text).not.toContain('Pingo')
  })
})
