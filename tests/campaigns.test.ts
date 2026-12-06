import { describe, expect, it } from 'vitest'
import { adsetParams, campaignParams, creativeParams, launchProblem, PRESETS, portableTargeting, structureFrom, targetingFor, type Launch } from '../lib/campaigns/build'
import { activate, createCampaign, uploadMedia } from '../lib/campaigns/meta'
import type { Graph } from '../lib/meta/write'

const preset = (id: string) => PRESETS.find((p) => p.id === id)!.structure
const launch: Launch = { name: 'Pizzaria · Tráfego', dailyBudget: 30, pageId: '111111', igUserId: '222222', pixelId: null, link: 'https://pizzaria.com.br', message: 'Peça já', headline: 'Pizza quente', cta: 'ORDER_NOW', geo: null, ageMin: 18, ageMax: 65 }

describe('modelos e parâmetros', () => {
  it('tudo nasce pausado; orçamento em centavos no lugar certo', () => {
    const st = preset('preset:trafego-site')
    expect(campaignParams(st, launch)).toMatchObject({ status: 'PAUSED', objective: 'OUTCOME_TRAFFIC', is_adset_budget_sharing_enabled: false })
    expect(campaignParams(st, launch).daily_budget).toBeUndefined()
    const s = adsetParams(st, launch, 'C1', new Date('2026-12-07T12:00:00Z'))
    expect(s).toMatchObject({ status: 'PAUSED', daily_budget: '3000', campaign_id: 'C1', optimization_goal: 'LANDING_PAGE_VIEWS', destination_type: 'WEBSITE' })
    const vendas = preset('preset:vendas-site')
    expect(campaignParams(vendas, launch)).toMatchObject({ daily_budget: '3000' })
    expect(adsetParams(vendas, { ...launch, pixelId: '999' }, 'C1').promoted_object).toEqual({ pixel_id: '999', custom_event_type: 'PURCHASE' })
    expect(adsetParams(vendas, launch, 'C1').daily_budget).toBeUndefined()
  })
  it('WhatsApp usa a página e o botão de mensagem; post do Instagram vira anúncio do próprio post', () => {
    const st = preset('preset:engajamento-whatsapp')
    expect(adsetParams(st, launch, 'C1').promoted_object).toEqual({ page_id: '111111' })
    const img = creativeParams(st, launch, { type: 'image', hash: 'h1', label: 'a.png' }, 0) as any
    expect(img.object_story_spec.link_data.call_to_action.type).toBe('WHATSAPP_MESSAGE')
    expect(img.object_story_spec.link_data.link).toBe('https://api.whatsapp.com/send')
    const ig = creativeParams(preset('preset:engajamento-post'), launch, { type: 'instagram', mediaId: 'M1', label: 'post' }, 0) as any
    expect(ig).toMatchObject({ object_id: '111111', instagram_user_id: '222222', source_instagram_media_id: 'M1' })
    expect(ig.call_to_action).toBeUndefined()
  })
  it('público: cidade com raio, idade e Advantage+ desligado fora da faixa', () => {
    const st = preset('preset:trafego-site')
    expect(targetingFor(st, { ...launch, geo: { kind: 'cidade', key: '2433', radiusKm: 5 } }).geo_locations).toEqual({ cities: [{ key: '2433', radius: 17, distance_unit: 'kilometer' }] })
    expect(targetingFor(st, { ...launch, ageMin: 30 }).targeting_automation).toEqual({ advantage_audience: 0 })
    expect(targetingFor(st, launch).targeting_automation).toEqual({ advantage_audience: 1 })
  })
  it('o que falta para lançar', () => {
    const st = preset('preset:trafego-site')
    const c = [{ type: 'image' as const, hash: 'h', label: 'x' }]
    expect(launchProblem(st, launch, c)).toBeNull()
    expect(launchProblem(st, { ...launch, dailyBudget: 5 }, c)).toMatch(/mínimo/)
    expect(launchProblem(st, { ...launch, link: 'pizzaria.com' }, c)).toMatch(/https/)
    expect(launchProblem(preset('preset:vendas-site'), launch, c)).toMatch(/pixel/)
    expect(launchProblem(st, { ...launch, igUserId: null }, [{ type: 'instagram', mediaId: 'm', label: 'p' }])).toMatch(/Instagram/)
    expect(launchProblem(st, launch, [])).toMatch(/criativo/)
  })
  it('copia a estrutura de uma campanha sem levar públicos da outra conta', () => {
    const st = structureFrom(
      { objective: 'OUTCOME_ENGAGEMENT', special_ad_categories: ['NONE'] },
      { optimization_goal: 'CONVERSATIONS', billing_event: 'IMPRESSIONS', destination_type: 'WHATSAPP', targeting: { age_min: 25, geo_locations: { cities: [{ key: '1' }] }, custom_audiences: [{ id: 'x' }], excluded_custom_audiences: [{ id: 'y' }] } },
      { call_to_action_type: 'WHATSAPP_MESSAGE', body: 'Fale com a gente' },
    )
    expect(st).toMatchObject({ objective: 'OUTCOME_ENGAGEMENT', destination: 'whatsapp', budgetMode: 'conjunto', message: 'Fale com a gente', specialAdCategories: [] })
    expect((st as any).targeting.custom_audiences).toBeUndefined()
    expect((st as any).targeting.excluded_custom_audiences).toBeUndefined()
    expect(structureFrom({ objective: 'OUTCOME_LEADS' }, {}, undefined)).toHaveProperty('error')
    expect(portableTargeting(undefined)).toHaveProperty('geo_locations')
  })
})

function fakeGraph(failOn?: string) {
  const calls: string[] = []
  let n = 0
  const g: Graph = {
    get: async (path) => {
      calls.push(`GET ${path}`)
      return { status: { video_status: 'ready' }, picture: 'https://x/thumb.jpg' } as any
    },
    post: async (path, params) => {
      calls.push(`POST ${path} ${(params as any).status ?? ''}`.trim())
      if (failOn && path.endsWith(failOn)) throw new Error('Meta: criativo inválido')
      if (path.endsWith('adimages')) return { images: { a: { hash: 'HASH' } } } as any
      return { id: `id${++n}` } as any
    },
    del: async (path) => {
      calls.push(`DELETE ${path}`)
    },
  }
  return { g, calls }
}

describe('criação na Meta', () => {
  const st = preset('preset:trafego-site')
  it('cria campanha, conjunto, criativos e anúncios pausados', async () => {
    const { g, calls } = fakeGraph()
    const r = await createCampaign(g, '123', st, launch, [{ type: 'image', hash: 'h', label: 'a' }, { type: 'image', hash: 'h2', label: 'b' }])
    expect(r.adIds).toHaveLength(2)
    expect(calls.filter((c) => c.startsWith('POST act_123/'))).toEqual([
      'POST act_123/campaigns PAUSED', 'POST act_123/adsets PAUSED', 'POST act_123/adcreatives', 'POST act_123/ads PAUSED', 'POST act_123/adcreatives', 'POST act_123/ads PAUSED',
    ])
  })
  it('se um passo falha, apaga a campanha criada e repassa o erro', async () => {
    const { g, calls } = fakeGraph('adcreatives')
    await expect(createCampaign(g, '123', st, launch, [{ type: 'image', hash: 'h', label: 'a' }])).rejects.toThrow(/criativo inválido/)
    expect(calls).toContain('DELETE id1')
  })
  it('ativar liga anúncios, conjunto e campanha', async () => {
    const { g, calls } = fakeGraph()
    await activate(g, { campaignId: 'C', adsetId: 'S', adIds: ['A1'] })
    expect(calls).toEqual(['POST A1 ACTIVE', 'POST S ACTIVE', 'POST C ACTIVE'])
  })
  it('sobe imagem (hash) e vídeo (espera ficar pronto)', async () => {
    const { g } = fakeGraph()
    expect(await uploadMedia(g, '123', { type: 'image', bytes: Buffer.from('x'), label: 'a.png' })).toEqual({ type: 'image', hash: 'HASH', label: 'a.png' })
    expect(await uploadMedia(g, '123', { type: 'video', url: 'https://s/v.mp4', label: 'v.mp4' }, async () => undefined)).toMatchObject({ type: 'video', thumb: 'https://x/thumb.jpg' })
  })
})
