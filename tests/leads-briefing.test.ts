import { describe, expect, it } from 'vitest'
import { bant, callUrl, fmtPhoneBr, isMobile, leadBriefingEmail, whatsappUrl, type LeadBrief } from '../lib/leads/briefing'

const lead: LeadBrief = {
  name: 'Clínica Sorriso Teste',
  category: 'Clínica odontológica',
  city: 'Águas Claras',
  uf: 'DF',
  phone: '5561999990000',
  partners: ['Ana Souza'],
  openedAt: '2026-03-10',
  googleReviews: 12,
  googleRating: 4.8,
  adsActive: false,
  sources: ['Receita Federal', 'Google'],
}
const now = new Date('2026-11-30T15:00:00Z')

describe('ficha do lead (BANT)', () => {
  it('B, A, N, T com indícios e a pergunta para confirmar', () => {
    const b = bant(lead, now)
    expect(b.map((x) => x.letter)).toEqual(['B', 'A', 'N', 'T'])
    expect(b[0]!.known.join(' ')).toMatch(/12 avaliações no Google \(nota 4,8\)/)
    expect(b[1]!.known[0]).toBe('Sócio(s) na Receita: Ana Souza')
    expect(b[2]!.known.join(' ')).toMatch(/Sem site/)
    expect(b[3]!.known[0]).toMatch(/aberta há 8 mes\(es\)/)
    for (const it of b) expect(it.ask.length).toBeGreaterThan(20)
  })

  it('sem dados: cada letra ainda traz a pergunta', () => {
    const b = bant({ name: 'X', phone: '556133330000', website: 'https://x.com.br', instagram: '@x' }, now)
    expect(b[0]!.known).toEqual([])
    expect(b[1]!.known).toEqual([])
    expect(b[0]!.ask).toMatch(/investem/)
  })

  it('botões: ligar (tel:) e WhatsApp com a mensagem pronta', () => {
    expect(callUrl(lead)).toBe('tel:+5561999990000')
    const wa = whatsappUrl(lead)
    expect(wa.startsWith('https://wa.me/5561999990000?text=')).toBe(true)
    expect(decodeURIComponent(wa.split('text=')[1]!)).toMatch(/Undercut.*Clínica Sorriso Teste/)
  })

  it('celular x fixo e formatação', () => {
    expect(isMobile('5561999990000')).toBe(true)
    expect(isMobile('556133330000')).toBe(false)
    expect(fmtPhoneBr('5561999990000')).toBe('(61) 99999-0000')
  })

  it('e-mail: assunto de teste, botões, BANT e aberturas; nome com HTML é escapado', () => {
    const m = leadBriefingEmail({ ...lead, name: 'Clínica <b>X</b>' }, { test: true, now })
    expect(m.subject).toBe('[TESTE] Lead: Clínica <b>X</b> · Águas Claras/DF — BANT e abordagem')
    expect(m.html).toContain('Clínica &lt;b&gt;X&lt;/b&gt;')
    expect(m.html).not.toContain('<b>X</b>')
    expect(m.html).toContain('href="tel:+5561999990000"')
    expect(m.html).toContain('📞 Ligar agora')
    expect(m.html).toContain('💬 Abrir no WhatsApp')
    expect(m.html).toContain('MÉTODO BANT')
    expect(m.html).toContain('NA LIGAÇÃO')
    expect(m.html).toContain('https://undercuthub.vercel.app/brand/icon128.png')
    expect(m.text).toMatch(/Pergunte:/)
  })
})
