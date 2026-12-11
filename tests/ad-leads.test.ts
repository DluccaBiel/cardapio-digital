import { describe, expect, it } from 'vitest'
import { adLeadSchema, brPhone, classifyLead, groupTarget, leadMessage, pickUtm } from '../lib/leads/ad-leads'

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
  it('recusa nome vazio', () => {
    expect(adLeadSchema.safeParse({ ...base, nome: ' ' }).success).toBe(false)
    expect(adLeadSchema.safeParse(base).success).toBe(true)
  })
  it('monta a ficha do grupo com respostas, origem e link de WhatsApp', () => {
    const l = adLeadSchema.parse(base)
    const m = leadMessage(l, '61999991234', new Date('2026-12-07T15:30:00Z'))
    expect(m).toContain('LEAD A*')
    expect(m).toContain('Pontos: 7/9 (porte 2 · verba 2 · prazo 3)')
    expect(m).toContain('Chame em até 1 minuto')
    expect(m).toContain('Ana Souza')
    expect(m).toContain('(61) 99999-1234')
    expect(m).toContain('Facetas ou lentes')
    expect(m).toContain('R$ 1 a 3 mil')
    expect(m).toContain('meta · facetas-df')
    expect(m).toContain('07/12, 12:30')
    expect(m).toContain('https://wa.me/5561999991234?text=')
    expect(m).not.toMatch(/\n{3,}/)
  })
  it('classifica A, B e C por porte, verba e prazo (a classe do navegador é ignorada)', () => {
    const c = (faturamento: string, verba: string, prazo: string, procedimento = 'Facetas ou lentes') => classifyLead({ procedimento, faturamento, verba, prazo }).nivel
    expect(c('R$ 20 a 50 mil', 'R$ 1 a 3 mil', 'Agora')).toBe('A')
    expect(c('Acima de R$ 100 mil', 'Acima de R$ 3 mil', 'Nos próximos 30 dias')).toBe('A')
    expect(c('Até R$ 20 mil', 'Acima de R$ 3 mil', 'Agora')).toBe('B')
    expect(c('R$ 50 a 100 mil', 'Até R$ 1 mil', 'Agora')).toBe('B')
    expect(c('Acima de R$ 100 mil', 'Acima de R$ 3 mil', 'Mais para frente')).toBe('B')
    expect(c('Até R$ 20 mil', 'Até R$ 1 mil', 'Mais para frente')).toBe('C')
    expect(c('Acima de R$ 100 mil', 'Não tenho verba agora', 'Agora')).toBe('C')
    expect(c('Acima de R$ 100 mil', 'Acima de R$ 3 mil', 'Só estou pesquisando')).toBe('C')
    expect(c('Acima de R$ 100 mil', 'Acima de R$ 3 mil', 'Agora', 'Não tenho clínica')).toBe('C')
    expect(classifyLead({ procedimento: '', faturamento: '', verba: '', prazo: '' })).toMatchObject({ nivel: 'C', total: 0 })
  })
  it('marca quando a mesma pessoa envia de novo', () => {
    expect(leadMessage(adLeadSchema.parse({ ...base, nivel: 'A', verba: 'Não tenho verba agora' }), '61999991234', new Date(), true)).toContain('LEAD C* — LP (enviou de novo)')
    expect(leadMessage(adLeadSchema.parse({ ...base, verba: 'Não tenho verba agora' }), '61999991234')).toContain('Chame em até 1 minuto')
  })
})

describe('códigos de clique longos', () => {
  it('não corta fbclid/fbc (a Meta precisa do código inteiro para ligar o lead ao anúncio)', async () => {
    const { pickUtm, adLeadSchema } = await import('../lib/leads/ad-leads')
    const long = 'IwZXh0bgNhZW0BMABhZGlkAasd' + 'x'.repeat(300)
    const o = pickUtm({ fbclid: long, fbc: `fb.1.1796900000000.${long}`, utm_campaign: 'c'.repeat(300) })
    expect(o.fbclid).toBe(long)
    expect(o.fbc!.endsWith(long)).toBe(true)
    expect(o.utm_campaign!.length).toBe(200)
    expect(adLeadSchema.safeParse({ nome: 'Ana', telefone: '61999990000', origem: { fbclid: long } }).success).toBe(true)
  })
})
