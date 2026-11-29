import { describe, expect, it } from 'vitest'
import { bestVideoThumb, creativeInfo, creativeVideoId, isSmallThumb, safeAdLink, type CampaignResult } from '../lib/reports/blocks'
import { emptyMetrics } from '../lib/reports/blocks'
import { composeReport, DEFAULT_SHOW, highlights, reportMessage, type ReportSource } from '../lib/reports/format'

const CDN = 'https://scontent.xx.fbcdn.net/v/t45/foto.jpg'

describe('criativo real (formato, imagem e link)', () => {
  it('vídeo: pelo video_id, quadro do vídeo e prévia compartilhável', () => {
    const r = creativeInfo({ video_id: '123', thumbnail_url: CDN, object_type: 'VIDEO' }, 'https://fb.me/abc123')
    expect(r).toEqual({ format: 'video', thumbnail: CDN, link: 'https://fb.me/abc123' })
  })

  it('vídeo dentro do object_story_spec ou do asset_feed_spec (criativo dinâmico)', () => {
    expect(creativeInfo({ object_story_spec: { video_data: { video_id: '9', image_url: CDN } } }).format).toBe('video')
    expect(creativeInfo({ asset_feed_spec: { videos: [{ video_id: '1', thumbnail_url: CDN }] } })).toMatchObject({ format: 'video', thumbnail: CDN })
  })

  it('estático e carrossel', () => {
    expect(creativeInfo({ object_type: 'PHOTO', image_url: CDN }).format).toBe('image')
    expect(creativeInfo({ object_story_spec: { link_data: { picture: CDN, child_attachments: [{}, {}, {}] } } })).toMatchObject({ format: 'carousel', thumbnail: CDN })
  })

  it('link: prévia → Instagram → post do Facebook; outros domínios são recusados', () => {
    expect(creativeInfo({ instagram_permalink_url: 'https://www.instagram.com/p/XYZ/' }).link).toBe('https://www.instagram.com/p/XYZ/')
    expect(creativeInfo({ effective_object_story_id: '111_222' }).link).toBe('https://www.facebook.com/111_222')
    expect(creativeInfo({ effective_object_story_id: '111/../x' }).link).toBeNull()
    expect(safeAdLink('https://evil.example.com/fb.me')).toBeNull()
    expect(safeAdLink('http://fb.me/abc')).toBeNull()
  })

  it('prefere a imagem ORIGINAL à miniatura de 64 px (estático e capa do vídeo)', () => {
    const MINI = 'https://scontent.xx.fbcdn.net/v/t45/mini_64.jpg'
    expect(creativeInfo({ object_type: 'PHOTO', thumbnail_url: MINI, image_url: CDN }).thumbnail).toBe(CDN)
    expect(creativeInfo({ video_id: '7', thumbnail_url: MINI, object_story_spec: { video_data: { video_id: '7', image_url: CDN } } }).thumbnail).toBe(CDN)
    // só a miniatura: usa, e marca que vale buscar a capa grande
    const cr = { video_id: '7', thumbnail_url: MINI }
    expect(creativeInfo(cr).thumbnail).toBe(MINI)
    expect(isSmallThumb(cr, MINI)).toBe(true)
    expect(creativeVideoId(cr)).toBe('7')
    expect(creativeVideoId({ video_id: '../x' })).toBeNull()
  })

  it('capa do vídeo: a preferida (se grande) ou a maior; só servidores da Meta', () => {
    const big = 'https://scontent.xx.fbcdn.net/big.jpg'
    const pref = 'https://scontent.xx.fbcdn.net/pref.jpg'
    expect(bestVideoThumb([{ uri: CDN, width: 120, height: 90 }, { uri: big, width: 1280, height: 720 }])).toBe(big)
    expect(bestVideoThumb([{ uri: pref, width: 640, height: 360, is_preferred: true }, { uri: big, width: 1280, height: 720 }])).toBe(pref)
    expect(bestVideoThumb([{ uri: CDN, width: 120, height: 90, is_preferred: true }, { uri: big, width: 1280, height: 720 }])).toBe(big)
    expect(bestVideoThumb([{ uri: 'https://evil.example.com/a.jpg', width: 2000, height: 2000 }])).toBeNull()
    expect(bestVideoThumb(undefined)).toBeNull()
  })

  it('imagem fora dos servidores da Meta não é usada', () => {
    expect(creativeInfo({ thumbnail_url: 'https://evil.example.com/x.jpg', image_url: 'http://fbcdn.net/x.jpg' }).thumbnail).toBeNull()
  })

  it('sem criativo: sem formato, mantém o link da prévia', () => {
    expect(creativeInfo(undefined, 'https://fb.me/z')).toEqual({ format: null, thumbnail: null, link: 'https://fb.me/z' })
  })
})

const camp = (over: Partial<CampaignResult>): CampaignResult => ({
  id: '1',
  name: 'Campanha',
  status: 'ACTIVE',
  objective: null,
  kind: 'sales',
  spend: 500,
  reach: 4000,
  impressions: 20000,
  clicks: 80,
  result: 3,
  revenue: 300,
  prev: { spend: 500, result: 10, revenue: 900 },
  metrics: { ...emptyMetrics(), impressions: 20000, reach: 4000, linkClicks: 80 },
  ...over,
})

const src = (over: Partial<ReportSource> = {}): ReportSource => ({
  adAccountId: '11111111-1111-1111-1111-111111111111',
  clientId: null,
  title: 'Pizzaria Teste',
  accountName: 'CA Pizzaria',
  accountId: 'act_1',
  workspaceName: 'Agência',
  periodKey: 'last',
  period: { since: '2026-11-16', until: '2026-11-22' },
  previous: { since: '2026-11-09', until: '2026-11-15' },
  campaigns: [camp({})],
  reach: 4000,
  impressions: 20000,
  topAds: [{ id: 'a1', name: 'Pizza no forno', campaignId: '1', kind: 'sales', spend: 120, result: 3, thumbnail: CDN, format: 'video', link: 'https://fb.me/abc' }],
  balance: { kind: 'pix', available: 30, debt: 0, unbilled: 0, daysLeft: 2 },
  generatedAt: '2026-11-23T12:00:00Z',
  ...over,
})

describe('pontos de atenção com "como resolver"', () => {
  const p = composeReport(src(), { mode: 'merged', selected: [], show: DEFAULT_SHOW })

  it('cada ponto traz o problema e a solução', () => {
    const h = highlights(p)
    expect(h.attention.length).toBeGreaterThan(0)
    expect(h.attention.length).toBeLessThanOrEqual(3)
    for (const a of h.attention) {
      expect(a.issue.length).toBeGreaterThan(10)
      expect(a.fix.length).toBeGreaterThan(20)
    }
    expect(h.attention.some((a) => /ROAS abaixo de 1x/.test(a.issue))).toBe(true)
  })

  it('a mensagem mostra o problema e "Como resolver" logo abaixo', () => {
    const msg = reportMessage(p)
    expect(msg).toContain('⚠️ *Pontos de atenção:*')
    const at = msg.slice(msg.indexOf('Pontos de atenção'))
    expect(at).toMatch(/• ROAS abaixo de 1x[^\n]*\n {3}👉 \*Como resolver:\* Concentrar a verba/)
  })
})

describe('melhor anúncio na mensagem', () => {
  it('diz se é vídeo ou estático e dá o link para ver', () => {
    const msg = reportMessage(composeReport(src(), { mode: 'merged', selected: [], show: DEFAULT_SHOW }))
    expect(msg).toContain('🏆 *Melhor anúncio:* Pizza no forno')
    expect(msg).toContain('🎬 Vídeo · 3 ')
    expect(msg).toContain('👉 Ver o anúncio: https://fb.me/abc')
  })

  it('estático aparece como "Imagem estática"; relatório antigo (sem formato/link) não quebra', () => {
    const img = reportMessage(composeReport(src({ topAds: [{ id: 'a1', name: 'Combo', campaignId: '1', kind: 'sales', spend: 1, result: 2, thumbnail: null, format: 'image', link: null }] }), { mode: 'merged', selected: [], show: DEFAULT_SHOW }))
    expect(img).toContain('🖼️ Imagem estática · 2 ')
    expect(img).not.toContain('Ver o anúncio')
    const old = reportMessage(composeReport(src({ topAds: [{ id: 'a1', name: 'Antigo', campaignId: '1', kind: 'sales', spend: 1, result: 2, thumbnail: null }] }), { mode: 'merged', selected: [], show: DEFAULT_SHOW }))
    expect(old).toContain('🏆 *Melhor anúncio:* Antigo')
  })
})
