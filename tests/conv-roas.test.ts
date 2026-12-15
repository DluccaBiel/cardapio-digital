import { describe, expect, it } from 'vitest'
import { estimateConversationRoas } from '../lib/reports/campaign-results'

describe('ROAS estimado por conversas (expectativa)', () => {
  it('conversas × taxa × ticket ÷ investimento, em três cenários', () => {
    const e = estimateConversationRoas(500, 100, 150, 10) // R$ 5 por conversa
    expect(e.costPerConversation).toBe(5)
    expect(e.valuePerConversation).toBe(15)
    expect(e.scenarios.map((s) => [s.key, s.rate, s.sales, s.revenue, s.roas])).toEqual([
      ['cauteloso', 5, 5, 750, 1.5],
      ['provavel', 10, 10, 1500, 3],
      ['otimista', 15, 15, 2250, 4.5],
    ])
    expect(e.breakEvenRate).toBe(3.3) // 5 ÷ 150
    expect(e.breakEvenCost).toBe(15)
  })

  it('sem ticket ou sem gasto não inventa número; taxa limitada a 100%', () => {
    const e = estimateConversationRoas(0, 40, 0, 80)
    expect(e.costPerConversation).toBeNull()
    expect(e.breakEvenRate).toBeNull()
    expect(e.scenarios.every((s) => s.roas === 0)).toBe(true)
    expect(e.scenarios[2].rate).toBe(100)
  })
})
