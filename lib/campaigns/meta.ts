/**
 * Onboard de campanhas — conversa com a Marketing API. SOMENTE servidor.
 * Criação: campanha → conjunto → criativos → anúncios, tudo PAUSADO. Se qualquer passo falhar, apaga a
 * campanha criada (a Meta apaga conjunto e anúncios junto) e devolve a mensagem da Meta.
 */
import type { Graph } from '../meta/write'
import { adParams, adsetParams, campaignParams, creativeParams, structureFrom, type Creative, type Launch, type SourceAdset, type SourceCampaign, type SourceCreative, type Structure } from './build'

export type PageOption = { id: string; name: string; igId: string | null; igUsername: string | null }
export type Assets = { pages: PageOption[]; pixels: { id: string; name: string }[]; campaigns: { id: string; name: string; objective: string; status: string }[] }
export type IgMedia = { id: string; caption: string; type: string; thumb: string | null; permalink: string | null; at: string | null }

const act = (digits: string) => `act_${digits.replace(/^act_/, '')}`

export async function loadAssets(g: Graph, actDigits: string): Promise<Assets> {
  const [pages, pixels, campaigns] = await Promise.all([
    g.get<{ data?: any[] }>(`${act(actDigits)}/promote_pages`, { fields: 'id,name,instagram_business_account{id,username}', limit: '50' }).catch(() => ({ data: [] })),
    g.get<{ data?: any[] }>(`${act(actDigits)}/adspixels`, { fields: 'id,name', limit: '50' }).catch(() => ({ data: [] })),
    g.get<{ data?: any[] }>(`${act(actDigits)}/campaigns`, { fields: 'id,name,objective,effective_status', limit: '60' }),
  ])
  return {
    pages: (pages.data ?? []).map((p) => ({ id: String(p.id), name: String(p.name ?? p.id), igId: p.instagram_business_account?.id ?? null, igUsername: p.instagram_business_account?.username ?? null })),
    pixels: (pixels.data ?? []).map((p) => ({ id: String(p.id), name: String(p.name ?? p.id) })),
    campaigns: (campaigns.data ?? []).map((c) => ({ id: String(c.id), name: String(c.name ?? c.id), objective: String(c.objective ?? ''), status: String(c.effective_status ?? '') })),
  }
}

export async function loadIgMedia(g: Graph, igId: string): Promise<IgMedia[]> {
  const r = await g.get<{ data?: any[] }>(`${igId}/media`, { fields: 'id,caption,media_type,thumbnail_url,media_url,permalink,timestamp', limit: '30' })
  return (r.data ?? []).map((m) => ({
    id: String(m.id),
    caption: String(m.caption ?? '').slice(0, 140),
    type: String(m.media_type ?? ''),
    thumb: (m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url) ?? m.thumbnail_url ?? null,
    permalink: m.permalink ?? null,
    at: m.timestamp ?? null,
  }))
}

/** Lê a campanha, o conjunto ativo (ou o 1º) e o criativo do 1º anúncio dele. */
export async function readStructure(g: Graph, campaignId: string): Promise<Structure | { error: string }> {
  if (!/^\d{5,25}$/.test(campaignId)) return { error: 'Campanha inválida.' }
  const c = await g.get<SourceCampaign>(campaignId, { fields: 'objective,special_ad_categories,daily_budget,lifetime_budget' })
  const sets = await g.get<{ data?: (SourceAdset & { id: string; effective_status?: string })[] }>(`${campaignId}/adsets`, {
    fields: 'id,effective_status,optimization_goal,billing_event,destination_type,targeting,promoted_object',
    limit: '25',
  })
  const s = (sets.data ?? []).find((x) => x.effective_status === 'ACTIVE') ?? sets.data?.[0]
  let cr: SourceCreative | undefined
  if (s) {
    const ads = await g.get<{ data?: { creative?: SourceCreative }[] }>(`${s.id}/ads`, { fields: 'creative{call_to_action_type,body,title,object_story_spec}', limit: '5' }).catch(() => ({ data: [] }))
    cr = ads.data?.find((a) => a.creative)?.creative
  }
  return structureFrom(c, s, cr)
}

// ---------- mídia ----------

export type MediaIn = { type: 'image'; bytes: Buffer; label: string } | { type: 'video'; url: string; label: string } | { type: 'instagram'; mediaId: string; label: string }

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** Sobe imagem/vídeo na conta e devolve o criativo pronto para usar. Vídeo: espera a Meta processar (até ~2 min). */
export async function uploadMedia(g: Graph, actDigits: string, m: MediaIn, wait = sleep): Promise<Creative> {
  if (m.type === 'instagram') return { type: 'instagram', mediaId: m.mediaId, label: m.label }
  if (m.type === 'image') {
    const r = await g.post<{ images?: Record<string, { hash: string }> }>(`${act(actDigits)}/adimages`, { bytes: m.bytes.toString('base64') })
    const hash = Object.values(r.images ?? {})[0]?.hash
    if (!hash) throw new Error(`A Meta não devolveu a imagem "${m.label}".`)
    return { type: 'image', hash, label: m.label }
  }
  const v = await g.post<{ id?: string }>(`${act(actDigits)}/advideos`, { file_url: m.url, name: m.label.slice(0, 100) })
  if (!v.id) throw new Error(`A Meta não aceitou o vídeo "${m.label}".`)
  for (let i = 0; i < 40; i++) {
    const s = await g.get<{ status?: { video_status?: string }; picture?: string }>(v.id, { fields: 'status,picture' })
    if (s.status?.video_status === 'error') throw new Error(`A Meta não conseguiu processar o vídeo "${m.label}".`)
    if (s.status?.video_status === 'ready' && s.picture) return { type: 'video', videoId: v.id, thumb: s.picture, label: m.label }
    await wait(3000)
  }
  throw new Error(`O vídeo "${m.label}" ainda está sendo processado pela Meta. Tente de novo em alguns minutos.`)
}

// ---------- criação ----------

export type Created = { campaignId: string; adsetId: string; adIds: string[] }

export async function createCampaign(g: Graph, actDigits: string, st: Structure, l: Launch, creatives: Creative[], now = new Date()): Promise<Created> {
  const a = act(actDigits)
  const camp = await g.post<{ id: string }>(`${a}/campaigns`, campaignParams(st, l))
  try {
    const set = await g.post<{ id: string }>(`${a}/adsets`, adsetParams(st, l, camp.id, now))
    const adIds: string[] = []
    for (const [i, c] of creatives.entries()) {
      const cr = await g.post<{ id: string }>(`${a}/adcreatives`, creativeParams(st, l, c, i))
      const ad = await g.post<{ id: string }>(`${a}/ads`, adParams(l, set.id, cr.id, i))
      adIds.push(ad.id)
    }
    return { campaignId: camp.id, adsetId: set.id, adIds }
  } catch (e) {
    await g.del(camp.id).catch(() => undefined) // não deixa campanha pela metade na conta do cliente
    throw e
  }
}

/** Liga campanha, conjunto e anúncios (começa a gastar). */
export async function activate(g: Graph, c: Created): Promise<void> {
  for (const id of c.adIds) await g.post(id, { status: 'ACTIVE' })
  await g.post(c.adsetId, { status: 'ACTIVE' })
  await g.post(c.campaignId, { status: 'ACTIVE' })
}

/** Cidades para o público (busca da Meta). */
export async function searchCities(g: Graph, q: string): Promise<{ key: string; name: string; region: string }[]> {
  const r = await g.get<{ data?: any[] }>('search', { type: 'adgeolocation', location_types: '["city"]', country_code: 'BR', q: q.slice(0, 60), limit: '8' })
  return (r.data ?? []).map((c) => ({ key: String(c.key), name: String(c.name), region: String(c.region ?? '') }))
}
