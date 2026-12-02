import { afterEach, describe, expect, it } from 'vitest'
import { allowedSections, sectionOf } from '../lib/access-menus'
import { panelLinkId, panelToken } from '../lib/client-panel/link'
import { nextSteps } from '../lib/client-panel/next-steps'
import { panelRange } from '../lib/client-panel/range'
import { EMPTY_METRICS, finalize, ZERO } from '../lib/meta/insights'

afterEach(() => void delete process.env.META_TOKEN_KEY)

describe('painel do cliente', () => {
  it('período: padrão 7 dias, escolhido, e inválidos voltam ao padrão', () => {
    expect(panelRange(undefined, undefined, '2026-12-02')).toMatchObject({ since: '2026-11-25', until: '2026-12-01', days: 7, prevSince: '2026-11-18', prevUntil: '2026-11-24', invalid: false })
    expect(panelRange('2026-11-01', '2026-11-03', '2026-12-02')).toMatchObject({ days: 3, prevSince: '2026-10-29', prevUntil: '2026-10-31', invalid: false })
    for (const [a, b] of [['2026-11-05', '2026-11-01'], ['2026-02-30', '2026-03-02'], ['2026-12-01', '2026-12-03'], ['x', '2026-11-01'], ['2025-01-01', '2026-11-01']]) expect(panelRange(a, b, '2026-12-02')).toMatchObject({ days: 7, invalid: true })
  })
  it('link assinado: só o token exato abre', () => {
    const id = '11111111-2222-4333-8444-555555555555'
    expect(panelToken(id)).toBeNull()
    process.env.META_TOKEN_KEY = 'k'
    const t = panelToken(id)!
    expect(panelLinkId(t)).toBe(id)
    expect(panelLinkId('2' + t.slice(1))).toBeNull()
    expect(panelLinkId('x')).toBeNull()
  })
  it('próximos passos seguem os números', () => {
    const base = { current: EMPTY_METRICS, previous: EMPTY_METRICS, campaigns: [], ads: [], days: 7 }
    expect(nextSteps(base)[0]!.title).toBe('Ativar campanhas')
    const bad = finalize({ ...ZERO, spend: 200, impressions: 9000, reach: 2000, linkClicks: 30 })
    const t = nextSteps({ ...base, current: bad, campaigns: [{ id: '1', name: 'Zap', active: true, kind: 'messages', metrics: bad }] }).map((s) => s.title)
    expect(t).toEqual(['Revisar a campanha “Zap”', 'Criar anúncios que chamem mais atenção', 'Renovar os criativos'])
    const good = finalize({ ...ZERO, spend: 100, revenue: 500, purchases: 10, impressions: 1000, reach: 900, linkClicks: 40 })
    expect(nextSteps({ ...base, current: good, campaigns: [{ id: '1', name: 'V', active: true, kind: 'sales', metrics: good }] })[0]!.title).toMatch(/Aumentar a verba/)
  })
})

describe('menus do acesso', () => {
  it('visão geral sempre; configurações só para quem edita; menu fora da lista é ignorado', () => {
    expect(allowedSections(['contas', 'sdr', 'clientes-prospecao'], false)).toEqual(['visao-geral', 'clientes', 'contas'])
    expect(allowedSections([], true)).toContain('configuracoes')
    expect(sectionOf('/a/x/contas/1')).toBe('contas')
    expect(sectionOf('/a/x')).toBeNull()
  })
})
