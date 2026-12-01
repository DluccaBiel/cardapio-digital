import { describe, expect, it } from 'vitest'
import { costPerResult, detailsOf, nodeResult, parseCampaignResults, summarizeCampaigns, totalsByKind } from '../lib/reports/campaign-results'
import { fundingLabel } from '../lib/db/overview'

const act = (action_type: string, value: number) => ({ action_type, value: String(value) })

describe('resultados por campanha', () => {
  const rows = [
    {
      campaign_id: '1',
      campaign_name: 'Vendas cardápio',
      objective: 'OUTCOME_SALES',
      spend: '300',
      impressions: '10000',
      inline_link_clicks: '200',
      actions: [act('offsite_conversion.fb_pixel_purchase', 10), act('post_engagement', 50)],
      action_values: [act('offsite_conversion.fb_pixel_purchase', 1200)],
    },
    {
      campaign_id: '2',
      campaign_name: 'Engajamento WhatsApp',
      objective: 'OUTCOME_ENGAGEMENT',
      spend: '100',
      impressions: '5000',
      inline_link_clicks: '40',
      actions: [act('onsite_conversion.messaging_conversation_started_7d', 25), act('post_engagement', 300)],
    },
    { campaign_id: '3', campaign_name: 'Perfil', objective: 'OUTCOME_TRAFFIC', spend: '50', actions: [act('instagram_profile_visit', 100)] },
    { campaign_id: '4', campaign_name: 'Parada', objective: 'OUTCOME_TRAFFIC', spend: '0' },
  ]
  const adsets = [
    { campaign_id: '2', optimization_goal: 'CONVERSATIONS', destination_type: 'WHATSAPP' },
    { campaign_id: '3', optimization_goal: 'VISIT_INSTAGRAM_PROFILE', destination_type: 'INSTAGRAM_PROFILE' },
  ]

  it('classifica pelo objetivo + destino dos conjuntos e ignora campanha sem gasto', () => {
    const list = summarizeCampaigns(rows, adsets)
    expect(list.map((c) => [c.name, c.kind, c.result])).toEqual([
      ['Vendas cardápio', 'sales', 10],
      ['Engajamento WhatsApp', 'messages', 25],
      ['Perfil', 'profile', 100],
    ])
  })

  it('custo por resultado e métricas certas para cada tipo', () => {
    const [sales, msgs] = summarizeCampaigns(rows, adsets)
    expect(costPerResult(sales!)).toBe(30)
    expect(costPerResult(msgs!)).toBe(4)
    const sd = Object.fromEntries(detailsOf(sales!).map((d) => [d.label, d.value]))
    expect(sd.ROAS).toBe('4,00x')
    expect(sd['Ticket médio']).toContain('120')
    const md = detailsOf(msgs!).map((d) => d.label)
    expect(md).toContain('Conversas iniciadas')
    expect(md).toContain('Custo por conversa')
    expect(md).toContain('Engajamentos')
    expect(md).not.toContain('ROAS')
  })

  it('soma por tipo e aceita só o formato esperado do banco', () => {
    const list = summarizeCampaigns(rows, adsets)
    expect(totalsByKind([...list, ...list])[0]).toMatchObject({ kind: 'sales', result: 20, campaigns: 2 })
    expect(parseCampaignResults([{ id: '1', kind: 'sales' }, null, 'x', { id: 2 }])).toHaveLength(1)
    expect(parseCampaignResults(null)).toEqual([])
  })

  it('resultado de uma linha do gerenciador segue o tipo da campanha', () => {
    const m = { spend: 90, purchases: 0, conversations: 30, linkClicks: 10, reach: 1000 }
    expect(nodeResult('messages', m)).toEqual({ result: 30, cost: 3 })
    expect(nodeResult('sales', m)).toEqual({ result: 0, cost: null })
  })
})

describe('forma de pagamento (Pix x cartão)', () => {
  it('a correção manual vale mais que a Meta', () => {
    expect(fundingLabel({ funding_kind: 'card', account_type: 'postpaid', funding_override: 'pix' })).toBe('pix')
    expect(fundingLabel({ funding_kind: 'pix', account_type: 'prepaid', funding_override: 'card' })).toBe('card')
    expect(fundingLabel({ funding_kind: 'card', account_type: 'postpaid', funding_override: null })).toBe('card')
    expect(fundingLabel({ funding_kind: 'unknown', account_type: 'prepaid' })).toBe('pix')
  })
})
