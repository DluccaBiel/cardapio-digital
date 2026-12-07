import { describe, expect, it } from 'vitest'
import { adLeadSchema, brPhone, groupTarget, leadMessage, pickUtm } from '../lib/leads/ad-leads'

const base = { nome: 'Ana Souza', telefone: '(61) 99999-1234', clinica: 'Clínica Sorriso', cidade: 'Brasília', procedimento: 'Facetas ou lentes', faturamento: 'R$ 50 a 100 mil', verba: 'R$ 1 a 3 mil', prazo: 'Agora', nivel: 'quente', pagina: '/facetas', origem: { utm_source: 'meta', utm_campaign: 'facetas-df', fbclid: 'x', evil: 'y' } }

describe('leads dos anúncios', () => {
  it('normaliza telefone brasileiro', () => {
    expect(brPhone('(61) 99999-1234')).toBe('61999991234')
    expect(brPhone('+55 61 3333-4444')).toBe('6133334444')
    expect(brPhone('123')).toBeNull()
  })
  it('entende link, código e JID do grupo', () => {
    expect(groupTarget('https://chat.whatsapp.com/IwTBR8I4QSn8PdXPjs9wgb')).toEqual({ invite: 'IwTBR8I4QSn8PdXPjs9wgb' })
    expect(groupTarget('IwTBR8I4QSn8PdXPjs9wgb')).toEqual({ invite: 'IwTBR8I4QSn8PdXPjs9wgb' })
    expect(groupTarget('1203630@g.us')).toEqual({ jid: '1203630@g.us' })
    expect(groupTarget('')).toBeNull()
  })
  it('guarda só as chaves de origem conhecidas', () => {
    expect(pickUtm(base.origem)).toEqual({ utm_source: 'meta', utm_campaign: 'facetas-df', fbclid: 'x' })
  })
  it('recusa nome vazio e nível desconhecido', () => {
    expect(adLeadSchema.safeParse({ ...base, nome: ' ' }).success).toBe(false)
    expect(adLeadSchema.safeParse({ ...base, nivel: 'fora' }).success).toBe(false)
    expect(adLeadSchema.safeParse(base).success).toBe(true)
  })
  it('monta a ficha do grupo com respostas, origem e link de WhatsApp', () => {
    const l = adLeadSchema.parse(base)
    const m = leadMessage(l, '61999991234', new Date('2026-12-07T15:30:00Z'))
    expect(m).toContain('LEAD QUENTE')
    expect(m).toContain('Ana Souza')
    expect(m).toContain('(61) 99999-1234')
    expect(m).toContain('Facetas ou lentes')
    expect(m).toContain('R$ 1 a 3 mil')
    expect(m).toContain('meta · facetas-df')
    expect(m).toContain('07/12, 12:30')
    expect(m).toContain('https://wa.me/5561999991234?text=')
    expect(m).not.toMatch(/\n{3,}/)
  })
  it('marca quando a mesma pessoa envia de novo', () => {
    expect(leadMessage(adLeadSchema.parse({ ...base, nivel: 'morno' }), '61999991234', new Date(), true)).toContain('LEAD MORNO* — LP (enviou de novo)')
  })
})
