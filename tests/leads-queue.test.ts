import { describe, expect, it } from 'vitest'
import { attendedSig, attendedSigOk, inWindow, nextRegion, spacingMs } from '../lib/leads/queue'
import { leadBriefingEmail } from '../lib/leads/briefing'

describe('radar de leads (fila)', () => {
  const cfg = { days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00', dailyLimit: 30 }

  it('janela 10h–18h seg–sex em São Paulo', () => {
    expect(inWindow(cfg, new Date('2026-11-30T13:00:00Z'))).toBe(true) // seg 10:00
    expect(inWindow(cfg, new Date('2026-11-30T12:59:00Z'))).toBe(false) // seg 09:59
    expect(inWindow(cfg, new Date('2026-11-30T21:00:00Z'))).toBe(false) // seg 18:00
    expect(inWindow(cfg, new Date('2026-11-29T15:00:00Z'))).toBe(false) // domingo
  })

  it('30 fichas em 8 h → intervalo de 13,6 min (85% de 16); mínimo 3 min', () => {
    expect(spacingMs(cfg)).toBe(816_000)
    expect(spacingMs({ ...cfg, dailyLimit: 500 })).toBe(3 * 60_000)
  })

  it('região: nunca buscada primeiro; a mesma só depois de 7 dias', () => {
    const now = Date.parse('2026-11-30T12:00:00Z')
    const regions = [{ city: 'Asa Sul', uf: 'DF' }, { city: 'Guará', uf: 'DF' }]
    expect(nextRegion({ regions, searched: { 'Asa Sul|DF': '2026-11-29T00:00:00Z' } }, now)?.city).toBe('Guará')
    expect(nextRegion({ regions, searched: { 'Asa Sul|DF': '2026-11-29T00:00:00Z', 'Guará|DF': '2026-11-28T00:00:00Z' } }, now)).toBeNull()
    expect(nextRegion({ regions, searched: { 'Asa Sul|DF': '2026-11-20T00:00:00Z', 'Guará|DF': '2026-11-28T00:00:00Z' } }, now)?.city).toBe('Asa Sul')
  })

  it('link "Marcar como atendido" assinado por lead', () => {
    process.env.LEADS_MAIL_TOKEN = 'a'.repeat(64)
    const id = '11111111-1111-4111-8111-111111111111'
    const sig = attendedSig(id)!
    expect(sig).toMatch(/^[0-9a-f]{40}$/)
    expect(attendedSigOk(id, sig)).toBe(true)
    expect(attendedSigOk('22222222-2222-4222-8222-222222222222', sig)).toBe(false)
    expect(attendedSigOk(id, '0'.repeat(40))).toBe(false)
    delete process.env.LEADS_MAIL_TOKEN
    expect(attendedSig(id)).toBeNull()
  })

  it('ficha leva o botão de atendido quando há link', () => {
    const m = leadBriefingEmail({ name: 'Clínica X', phone: '5561999990000' }, { attendedUrl: 'https://undercuthub.vercel.app/api/leads/x/atendido?s=abc' })
    expect(m.html).toContain('✅ Marcar como atendido')
    expect(m.text).toContain('Marcar como atendido: https://undercuthub.vercel.app/api/leads/x/atendido?s=abc')
    expect(leadBriefingEmail({ name: 'Clínica X', phone: '5561999990000' }).html).not.toContain('Marcar como atendido</a>')
  })
})
