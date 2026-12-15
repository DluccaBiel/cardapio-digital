import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchStructure } from '../lib/meta/insights'

process.env.META_APP_SECRET ||= 'segredo-de-teste'
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
afterEach(() => vi.unstubAllGlobals())

/** Meta falsa: 600 anúncios antigos + 2 ativos; detalhes por ?ids=; miniatura grande pelo nó do criativo. */
function fakeMeta(opts: { slowDetails?: boolean; detailsFail?: boolean } = {}) {
  const calls: string[] = []
  const ads = [
    { id: '900', name: 'Ativo 1', adset_id: 's1', campaign_id: 'c1', effective_status: 'ACTIVE', creative: { id: 'cr900', thumbnail_url: 'https://scontent.fbcdn.net/p64x64/a.jpg' } },
    { id: '901', name: 'Ativo 2', adset_id: 's1', campaign_id: 'c1', effective_status: 'ACTIVE', creative: { id: 'cr901', thumbnail_url: 'https://scontent.fbcdn.net/p64x64/b.jpg' } },
    ...Array.from({ length: 600 }, (_, i) => ({ id: String(1000 + i), name: `Velho ${i}`, adset_id: 's1', campaign_id: 'c1', effective_status: 'PAUSED', creative: { id: `crv${i}`, thumbnail_url: 'https://scontent.fbcdn.net/p64x64/v.jpg' } })),
  ]
  const fetchMock = vi.fn(async (url: string) => {
    const u = new URL(url)
    calls.push(u.pathname + (u.searchParams.get('filtering') ? '?filtering' : ''))
    if (u.searchParams.get('ids')) return new Response(JSON.stringify({ error: { code: 100, message: 'The ids query parameter is deprecated in v26.0+.' } }), { status: 400 })
    if (u.pathname.endsWith('/campaigns')) return json({ data: [{ id: 'c1', name: 'Campanha', effective_status: 'ACTIVE', objective: 'OUTCOME_SALES' }] })
    if (u.pathname.endsWith('/adsets')) return json({ data: [{ id: 's1', name: 'Conjunto', campaign_id: 'c1', effective_status: 'ACTIVE' }] })
    if (u.pathname.endsWith('/insights')) return json({ data: [{ ad_id: '900', spend: '50' }, { ad_id: '1003', spend: '10' }] })
    if (u.pathname.endsWith('/ads') && u.searchParams.get('filtering')) {
      if (opts.detailsFail) return new Response(JSON.stringify({ error: { code: 1, message: 'Please reduce the amount of data' } }), { status: 500 })
      if (opts.slowDetails) await new Promise((ok) => setTimeout(ok, 20_000))
      const ids = JSON.parse(u.searchParams.get('filtering')!)[0].value as string[]
      return json({ data: ids.map((id) => ({ id, preview_shareable_link: `https://fb.me/adspreview/${id}`, creative: { id: `cr${id}`, image_url: `https://scontent.fbcdn.net/full/${id}.jpg` } })) })
    }
    if (/\/\d+$/.test(u.pathname) && !u.pathname.endsWith('/act_1')) {
      if (opts.slowDetails) await new Promise((ok) => setTimeout(ok, 20_000))
      if (opts.detailsFail) return new Response(JSON.stringify({ error: { code: 1, message: 'x' } }), { status: 500 })
    }
    if (u.pathname.endsWith('/ads')) {
      const after = Number(u.searchParams.get('after') || 0)
      const page = ads.slice(after, after + 500)
      return json({ data: page, paging: after + 500 < ads.length ? { next: `${u.origin}${u.pathname}?${new URLSearchParams({ ...Object.fromEntries(u.searchParams), after: String(after + 500) })}` } : {} })
    }
    if (u.searchParams.get('ids')) {
      if (opts.detailsFail) return new Response(JSON.stringify({ error: { code: 1, message: 'Please reduce the amount of data' } }), { status: 500 })
      if (opts.slowDetails) await new Promise((ok) => setTimeout(ok, 20_000))
      const out: Record<string, unknown> = {}
      for (const id of u.searchParams.get('ids')!.split(',')) out[id] = { id, preview_shareable_link: `https://fb.me/adspreview/${id}`, creative: { id: `cr${id}`, image_url: `https://scontent.fbcdn.net/full/${id}.jpg` } }
      return json(out)
    }
    if (/\/cr\w+$/.test(u.pathname)) return json({ thumbnail_url: 'https://scontent.fbcdn.net/1080/x.jpg' })
    return json({ data: [] })
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

const flat = (camps: Awaited<ReturnType<typeof fetchStructure>>) => camps.flatMap((c) => (c.children ?? []).flatMap((s) => s.children ?? []))

describe('criativos do cliente', () => {
  it('lê todos os anúncios, mas só busca detalhes dos ativos/com gasto (imagem original + link)', async () => {
    const calls = fakeMeta()
    const ads = flat(await fetchStructure('tok-a', 'act_1', '2026-12-01', '2026-12-07'))
    expect(ads).toHaveLength(602)
    const a = ads.find((x) => x.id === '900')!
    expect(a.thumbnail).toBe('https://scontent.fbcdn.net/full/900.jpg')
    expect(a.link).toBe('https://fb.me/adspreview/900')
    expect(ads.find((x) => x.id === '1003')!.link).toBe('https://fb.me/adspreview/1003') // pausado com gasto no período
    expect(ads.find((x) => x.id === '1500')!.link ?? null).toBeNull() // antigo sem gasto: só a lista leve
    expect(calls.filter((c) => c.endsWith('?filtering'))).toHaveLength(1) // 3 anúncios importantes = 1 lote
  })

  it('Meta lenta nos detalhes: a tela abre em ~12 s com a imagem simples (nunca fica carregando)', async () => {
    fakeMeta({ slowDetails: true })
    const t = Date.now()
    const ads = flat(await fetchStructure('tok-b', 'act_2', '2026-12-01', '2026-12-07'))
    expect(Date.now() - t).toBeLessThan(16_000)
    expect(ads.find((x) => x.id === '900')!.thumbnail).toMatch(/fbcdn\.net/)
  }, 30_000)

  it('Meta recusa os detalhes: anúncios continuam aparecendo', async () => {
    fakeMeta({ detailsFail: true })
    const ads = flat(await fetchStructure('tok-c', 'act_3', '2026-12-01', '2026-12-07'))
    expect(ads).toHaveLength(602)
  }, 30_000)
})
