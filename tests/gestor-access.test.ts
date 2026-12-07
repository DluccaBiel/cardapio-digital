import { describe, expect, it } from 'vitest'
import { allowedSections, GESTOR_MENUS, pixMenuAllowed } from '../lib/access-menus'

describe('acesso de gestor', () => {
  it('gestor vê dashboard, contas, abastecimento, relatórios e configurações — e nada de prospecção/SDR', () => {
    const s = allowedSections(GESTOR_MENUS, true)
    for (const k of ['visao-geral', 'clientes', 'contas', 'abastecimento-pix', 'relatorios', 'configuracoes']) expect(s).toContain(k)
    for (const k of ['clientes-prospecao', 'sdr', 'onboard', 'disparos']) expect(s).not.toContain(k)
  })
  it('Pix: workspace comum sim; acesso só com o menu E edição', () => {
    expect(pixMenuAllowed(null)).toBe(true)
    expect(pixMenuAllowed({ can_edit: true, menus: GESTOR_MENUS })).toBe(true)
    expect(pixMenuAllowed({ can_edit: false, menus: GESTOR_MENUS })).toBe(false)
    expect(pixMenuAllowed({ can_edit: true, menus: ['visao-geral', 'contas'] })).toBe(false)
  })
})
