import fs from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

const ctx: any = { URL }
vm.runInNewContext(fs.readFileSync('apps/extensions/undercut-pix/report.js', 'utf8'), ctx)

describe('relatório da extensão PIX', () => {
  it('mostra os passos e esconde chave, código, conta, valor e e-mail', () => {
    const t = ctx.pixReport({
      version: '0.3.0',
      key: 'ck_live_segredo',
      recipe: { startUrl: 'https://business.facebook.com/billing?asset_id={CONTA}&token=abc', steps: [{ type: 'click', role: 'button', label: 'Adicionar fundos', same: 2 }, { type: 'amount', role: 'input-text', label: 'Valor' }] },
      log: ['Guardado 00020101021226BR.GOV', 'ck_live_abc a@b.com conta 802283580696061 R$ 60,00'],
    })
    expect(t).toContain('1. clica em "Adicionar fundos"')
    expect(t).toContain('2 iguais')
    expect(t).not.toMatch(/ck_live|segredo|000201|80228|60,00|a@b|token|abc/)
  })
  it('mostra a coleta automática sem números de conta nem código', () => {
    const t = ctx.pixReport({ version: '1', log: [], auto: true, autoLast: { at: 0, lines: ['Pingo: A Meta recusou. conta 1117845110874869 000201abc'] } })
    expect(t).toContain('COLETA AUTOMÁTICA: ligada')
    expect(t).toContain('Pingo: A Meta recusou')
    expect(t).not.toMatch(/1117845110874869|000201/)
  })
  it('explica quando ainda não aprendeu', () => expect(ctx.pixReport({ version: '1', log: [] })).toContain('modo antigo'))
})
