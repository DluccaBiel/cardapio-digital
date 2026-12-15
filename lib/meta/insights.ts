/**
 * Meta Graph API — dados por cliente para a tela de apresentação (SOMENTE servidor).
 *
 *   fetchAccountSeries  → totais do período + série diária (gasto, faturamento, cliques…)
 *   fetchStructure      → campanhas → conjuntos → anúncios (com criativo e métricas do período)
 *   fetchStatuses       → só o effective_status de campanhas/conjuntos/anúncios (polling "ao vivo")
 *
 * Todas as chamadas usam appsecret_proof (authParams) e só seguem paging.next da própria Graph API.
 */
import { createHash } from 'node:crypto'
import { authParams, graphBase, graphGet as graphGetRaw, graphVersion, isGraphUrl } from './graph'

// Memória curta das leituras da Meta (só GET, só no servidor): abrir/voltar à tela, trocar de aba ou dois
// pedidos iguais ao mesmo tempo não vão de novo à Meta. A chave é o hash da URL (o token nunca fica guardado à vista).
const MEMO_MS = 90_000
const memo = new Map<string, { at: number; p: Promise<unknown> }>()
function graphGet<T = any>(url: string): Promise<T> {
  const key = createHash('sha256').update(url).digest('base64url')
  const now = Date.now()
  const hit = memo.get(key)
  if (hit && now - hit.at < MEMO_MS) return hit.p as Promise<T>
  const p = graphGetRaw<T>(url)
  memo.set(key, { at: now, p })
  p.catch(() => memo.delete(key))
  if (memo.size > 400) for (const [k, v] of memo) if (now - v.at >= MEMO_MS || memo.size > 300) memo.delete(k)
  return p
}
import { classifyCampaign, creativeInfo, isSmallThumb, type Kind, type RawCreative } from '../reports/blocks'

type ActionValue = { action_type: string; value: string }

const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase']
const ADD_TO_CART = ['omni_add_to_cart', 'add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart', 'onsite_web_add_to_cart']
const LINK_CLICK = ['link_click']
const CONVERSATIONS = ['onsite_conversion.messaging_conversation_started_7d', 'onsite_conversion.total_messaging_connection']
const PROFILE_VISITS = ['instagram_profile_visit', 'onsite_conversion.instagram_profile_visit', 'ig_profile_visit']
const ENGAGEMENTS = ['post_engagement', 'page_engagement']
const LANDING_VIEWS = ['landing_page_view', 'omni_landing_page_view']
const LEADS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead']

/** Primeiro tipo presente da lista (a Meta repete o mesmo evento em vários tipos). */
export function firstOf(list: ActionValue[] | undefined, types: string[]): number {
  for (const t of types) {
    const hit = list?.find((a) => a.action_type === t)
    if (hit) return Number(hit.value) || 0
  }
  return 0
}

const G = () => `${graphBase()}/${graphVersion()}`
const num = (v: unknown) => Number(v ?? 0) || 0
const round2 = (n: number) => Math.round(n * 100) / 100

export type Metrics = {
  spend: number
  revenue: number
  impressions: number
  reach: number
  linkClicks: number
  addToCart: number
  purchases: number
  conversations: number
  profileVisits: number
  engagements: number
  landingViews: number
  leads: number
  roas: number
  ctr: number // CTR do link (%)
  cpc: number // custo por clique no link
  cpm: number
  costPerPurchase: number
}

export const EMPTY_METRICS: Metrics = {
  spend: 0,
  revenue: 0,
  impressions: 0,
  reach: 0,
  linkClicks: 0,
  addToCart: 0,
  purchases: 0,
  conversations: 0,
  profileVisits: 0,
  engagements: 0,
  landingViews: 0,
  leads: 0,
  roas: 0,
  ctr: 0,
  cpc: 0,
  cpm: 0,
  costPerPurchase: 0,
}

type Base = Pick<Metrics, 'spend' | 'revenue' | 'impressions' | 'reach' | 'linkClicks' | 'addToCart' | 'purchases' | 'conversations' | 'profileVisits' | 'engagements' | 'landingViews' | 'leads'>

/** Recalcula as taxas a partir das somas (nunca soma CTR/CPC). */
export function finalize(b: Base): Metrics {
  return {
    spend: round2(b.spend),
    revenue: round2(b.revenue),
    impressions: Math.round(b.impressions),
    reach: Math.round(b.reach),
    linkClicks: Math.round(b.linkClicks),
    addToCart: Math.round(b.addToCart),
    purchases: Math.round(b.purchases),
    conversations: Math.round(b.conversations ?? 0),
    profileVisits: Math.round(b.profileVisits ?? 0),
    engagements: Math.round(b.engagements ?? 0),
    landingViews: Math.round(b.landingViews ?? 0),
    leads: Math.round(b.leads ?? 0),
    roas: b.spend > 0 ? round2(b.revenue / b.spend) : 0,
    ctr: b.impressions > 0 ? round2((b.linkClicks / b.impressions) * 100) : 0,
    cpc: b.linkClicks > 0 ? round2(b.spend / b.linkClicks) : 0,
    cpm: b.impressions > 0 ? round2((b.spend / b.impressions) * 1000) : 0,
    costPerPurchase: b.purchases > 0 ? round2(b.spend / b.purchases) : 0,
  }
}

export function addBase(a: Base, b: Base): Base {
  return {
    spend: a.spend + b.spend,
    revenue: a.revenue + b.revenue,
    impressions: a.impressions + b.impressions,
    reach: a.reach + b.reach,
    linkClicks: a.linkClicks + b.linkClicks,
    addToCart: a.addToCart + b.addToCart,
    purchases: a.purchases + b.purchases,
    conversations: (a.conversations ?? 0) + (b.conversations ?? 0),
    profileVisits: (a.profileVisits ?? 0) + (b.profileVisits ?? 0),
    engagements: (a.engagements ?? 0) + (b.engagements ?? 0),
    landingViews: (a.landingViews ?? 0) + (b.landingViews ?? 0),
    leads: (a.leads ?? 0) + (b.leads ?? 0),
  }
}

export const ZERO: Base = { spend: 0, revenue: 0, impressions: 0, reach: 0, linkClicks: 0, addToCart: 0, purchases: 0, conversations: 0, profileVisits: 0, engagements: 0, landingViews: 0, leads: 0 }

type RawInsight = {
  date_start?: string
  ad_id?: string
  spend?: string
  impressions?: string
  reach?: string
  inline_link_clicks?: string
  actions?: ActionValue[]
  action_values?: ActionValue[]
}

function toBase(r: RawInsight | undefined): Base {
  if (!r) return { ...ZERO }
  const linkFromActions = firstOf(r.actions, LINK_CLICK)
  return {
    spend: num(r.spend),
    revenue: firstOf(r.action_values, PURCHASE),
    impressions: num(r.impressions),
    reach: num(r.reach),
    linkClicks: num(r.inline_link_clicks) || linkFromActions,
    addToCart: firstOf(r.actions, ADD_TO_CART),
    purchases: firstOf(r.actions, PURCHASE),
    conversations: firstOf(r.actions, CONVERSATIONS),
    profileVisits: firstOf(r.actions, PROFILE_VISITS),
    engagements: firstOf(r.actions, ENGAGEMENTS),
    landingViews: firstOf(r.actions, LANDING_VIEWS),
    leads: firstOf(r.actions, LEADS),
  }
}

/** Lista paginada de um edge (máx. `maxPages` páginas). */
async function listAll<T>(url: string, maxPages = 10): Promise<T[]> {
  const out: T[] = []
  let next: string | undefined = url
  let pages = 0
  while (next && pages < maxPages) {
    const page: { data?: T[]; paging?: { next?: string } } = await graphGet(next)
    out.push(...(page.data ?? []))
    const n = page.paging?.next
    next = isGraphUrl(n) ? n : undefined
    pages += 1
  }
  return out
}

const INSIGHT_FIELDS = 'spend,impressions,reach,inline_link_clicks,actions,action_values'

export type DayPoint = Base & { date: string }

/** Só os totais do período (1 chamada) — usado na Visão geral. */
export async function fetchAccountTotals(token: string, actId: string, since: string, until: string): Promise<Base & { hasData: boolean }> {
  const range = JSON.stringify({ since, until })
  const res = await graphGet<{ data?: RawInsight[] }>(`${G()}/${actId}/insights?${authParams(token, { fields: INSIGHT_FIELDS, time_range: range })}`)
  // Sem linha = a Meta não tem entrega nesse período (≠ erro).
  return { ...toBase(res.data?.[0]), hasData: Boolean(res.data?.length) }
}

/** Totais do período (com alcance real) + série diária de uma conta. */
export async function fetchAccountSeries(token: string, actId: string, since: string, until: string): Promise<{ totals: Base; days: DayPoint[] }> {
  const range = JSON.stringify({ since, until })
  const [totals, days] = await Promise.all([
    graphGet<{ data?: RawInsight[] }>(`${G()}/${actId}/insights?${authParams(token, { fields: INSIGHT_FIELDS, time_range: range })}`),
    listAll<RawInsight>(`${G()}/${actId}/insights?${authParams(token, { fields: INSIGHT_FIELDS, time_range: range, time_increment: '1', limit: '100' })}`, 4),
  ])
  return {
    totals: toBase(totals.data?.[0]),
    days: days.filter((d) => d.date_start).map((d) => ({ date: d.date_start!, ...toBase(d) })),
  }
}

// ============================================================================
// Estrutura: campanhas → conjuntos → anúncios
// ============================================================================

export type Level = 'campaign' | 'adset' | 'ad'

export type StructNode = {
  id: string
  level: Level
  name: string
  status: string // effective_status da Meta (ACTIVE, PAUSED, CAMPAIGN_PAUSED, ADSET_PAUSED, …)
  budget: string | null
  start: string | null
  end: string | null
  objective?: string | null
  /** Tipo de resultado pelo objetivo + metas/destinos dos conjuntos (conjuntos e anúncios herdam da campanha). */
  kind?: Kind
  thumbnail?: string | null
  /** Link para ver o anúncio (prévia da Meta, post do Instagram ou do Facebook). */
  link?: string | null
  accountId: string
  metrics: Metrics
  children?: StructNode[]
}

type RawCampaign = { id: string; name?: string; effective_status?: string; daily_budget?: string; lifetime_budget?: string; objective?: string; start_time?: string; stop_time?: string }
type RawAdset = RawCampaign & { campaign_id?: string; end_time?: string; optimization_goal?: string; destination_type?: string }
type RawAd = { id: string; name?: string; effective_status?: string; adset_id?: string; campaign_id?: string; preview_shareable_link?: string; creative?: RawCreative }

// Lista de anúncios LEVE (todos, rápida) e, só para os que importam (ativos ou com gasto no período, máx. 150),
// os detalhes do criativo — imagem ORIGINAL (não a miniatura de 64 px) e link para ver o anúncio — em lotes de 50.
// Tudo com prazo: se a Meta demorar, a tela abre com a imagem que já veio (nunca fica presa em "Carregando").
const AD_FIELDS_BASIC = 'id,name,adset_id,campaign_id,effective_status,creative{id,thumbnail_url}'
const AD_DETAIL_FIELDS =
  'preview_shareable_link,creative{id,thumbnail_url,image_url,object_type,video_id,instagram_permalink_url,effective_object_story_id,object_story_spec{video_data{video_id,image_url},link_data{picture}},asset_feed_spec{videos{video_id,thumbnail_url},images{url}}}'
const DETAIL_MS = 12_000
const THUMB_MS = 7_000

/** Espera a promessa até `ms`; depois segue com o que já tem (a promessa continua só para preencher `into`). */
const within = (p: Promise<unknown>, ms: number) => Promise.race([p.catch(() => undefined), new Promise((ok) => setTimeout(ok, ms))])

/**
 * Detalhes do criativo de vários anúncios: a própria lista de anúncios da conta filtrada por id (até 50 por chamada,
 * 3 por vez). Desde 12/2026 a Meta recusa o parâmetro `ids` (v26+). Se o filtro for recusado, lê anúncio por anúncio.
 */
async function adDetails(token: string, actId: string, ids: string[], into: Map<string, RawAd>): Promise<void> {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50))
  const one = async (id: string) => {
    try {
      into.set(id, await graphGet<RawAd>(`${G()}/${id}?${authParams(token, { fields: AD_DETAIL_FIELDS })}`))
    } catch {
      // fica com a miniatura simples
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(3, chunks.length) }, async () => {
      for (let c = chunks.shift(); c; c = chunks.shift()) {
        try {
          const filtering = JSON.stringify([{ field: 'ad.id', operator: 'IN', value: c }])
          const rows = await listAll<RawAd>(`${G()}/${actId}/ads?${authParams(token, { fields: `id,${AD_DETAIL_FIELDS}`, filtering, limit: '50' })}`, 2)
          for (const ad of rows) if (ad?.id) into.set(ad.id, ad)
        } catch {
          for (let i = 0; i < c.length; i += 8) await Promise.all(c.slice(i, i + 8).map(one))
        }
      }
    }),
  )
}

/** Miniatura grande (1080 px) direto no nó do criativo — lida pelo anúncio a Meta ignora o tamanho. Máx. 40, 8 por vez. */
async function bigThumbs(token: string, ids: string[], into: Map<string, string>): Promise<void> {
  const queue = [...new Set(ids)].filter((id) => /^\d+$/.test(id)).slice(0, 40)
  await Promise.all(
    Array.from({ length: Math.min(8, queue.length) }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const c = await graphGet<{ thumbnail_url?: string }>(`${G()}/${id}?${authParams(token, { fields: 'thumbnail_url', thumbnail_width: '1080', thumbnail_height: '1080' })}`)
          const url = safeImage(c.thumbnail_url)
          if (url) into.set(id, url)
        } catch {
          // fica com a imagem que já tinha
        }
      }
    }),
  )
}

/** Anúncios da conta; os ativos ou com gasto ganham imagem em boa qualidade e link de visualização. */
async function fetchAds(token: string, actId: string, spent: Promise<Set<string>>): Promise<(RawAd & { image: string | null; link: string | null })[]> {
  const ads = await listAll<RawAd>(`${G()}/${actId}/ads?${authParams(token, { fields: AD_FIELDS_BASIC, limit: '500' })}`, 6)
  const withSpend = await spent.catch(() => new Set<string>())
  const important = ads
    .filter((a) => a.effective_status === 'ACTIVE' || withSpend.has(a.id))
    .sort((a, b) => Number(b.effective_status === 'ACTIVE') - Number(a.effective_status === 'ACTIVE'))
    .slice(0, 150)
  const details = new Map<string, RawAd>()
  if (important.length) await within(adDetails(token, actId, important.map((a) => a.id), details), DETAIL_MS)
  const rows = ads.map((ad) => {
    const d = details.get(ad.id)
    const creative = d?.creative ?? ad.creative
    const info = creativeInfo(creative, d?.preview_shareable_link)
    return { ...ad, creative, image: info.thumbnail ?? safeImage(ad.creative?.thumbnail_url), link: info.link, small: isSmallThumb(creative, info.thumbnail) }
  })
  const need = rows.filter((r) => r.small && r.creative?.id && important.some((i) => i.id === r.id))
  if (need.length) {
    const big = new Map<string, string>()
    await within(bigThumbs(token, need.map((r) => r.creative!.id!), big), THUMB_MS)
    for (const r of rows) if (r.small && r.creative?.id && big.has(r.creative.id)) r.image = big.get(r.creative.id)!
  }
  return rows
}

const money = (cents: string | undefined, suffix: string) => (cents && /^\d+$/.test(cents) && cents !== '0' ? `R$ ${(Number(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${suffix}` : null)
const budgetOf = (r: { daily_budget?: string; lifetime_budget?: string }) => money(r.daily_budget, '/dia') ?? money(r.lifetime_budget, ' total')

/** Só aceita imagem HTTPS da Meta (fbcdn) — nada de URL arbitrária no painel. */
function safeImage(url: string | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return null
    return /(^|\.)(fbcdn\.net|facebook\.com|fbsbx\.com|cdninstagram\.com)$/.test(u.hostname) ? url : null
  } catch {
    return null
  }
}

export async function fetchStructure(token: string, actId: string, since: string, until: string): Promise<StructNode[]> {
  const range = JSON.stringify({ since, until })
  const insightsP = listAll<RawInsight>(`${G()}/${actId}/insights?${authParams(token, { level: 'ad', fields: `ad_id,${INSIGHT_FIELDS}`, time_range: range, limit: '500' })}`, 6)
  const spent = insightsP.then((rows) => new Set(rows.filter((r) => r.ad_id && Number(r.spend) > 0).map((r) => r.ad_id!)))
  const [campaigns, adsets, ads, insights] = await Promise.all([
    listAll<RawCampaign>(`${G()}/${actId}/campaigns?${authParams(token, { fields: 'id,name,effective_status,daily_budget,lifetime_budget,objective,start_time,stop_time', limit: '200' })}`, 5),
    listAll<RawAdset>(`${G()}/${actId}/adsets?${authParams(token, { fields: 'id,name,campaign_id,effective_status,daily_budget,lifetime_budget,start_time,end_time,optimization_goal,destination_type', limit: '300' })}`, 5),
    fetchAds(token, actId, spent),
    insightsP,
  ])

  const byAd = new Map<string, Base>()
  for (const r of insights) if (r.ad_id) byAd.set(r.ad_id, addBase(byAd.get(r.ad_id) ?? ZERO, toBase(r)))

  const adsBySet = new Map<string, StructNode[]>()
  const baseBySet = new Map<string, Base>()
  for (const ad of ads) {
    const base = byAd.get(ad.id) ?? ZERO
    const node: StructNode = {
      id: ad.id,
      level: 'ad',
      name: (ad.name || ad.id).slice(0, 160),
      status: ad.effective_status ?? 'UNKNOWN',
      budget: null,
      start: null,
      end: null,
      thumbnail: ad.image,
      link: ad.link,
      accountId: actId,
      metrics: finalize(base),
    }
    const set = ad.adset_id ?? '_'
    adsBySet.set(set, [...(adsBySet.get(set) ?? []), node])
    baseBySet.set(set, addBase(baseBySet.get(set) ?? ZERO, base))
  }

  const setsByCampaign = new Map<string, StructNode[]>()
  const baseByCampaign = new Map<string, Base>()
  for (const s of adsets) {
    const base = baseBySet.get(s.id) ?? ZERO
    const node: StructNode = {
      id: s.id,
      level: 'adset',
      name: (s.name || s.id).slice(0, 160),
      status: s.effective_status ?? 'UNKNOWN',
      budget: budgetOf(s),
      start: s.start_time ?? null,
      end: s.end_time ?? null,
      accountId: actId,
      metrics: finalize(base),
      children: sortNodes(adsBySet.get(s.id) ?? []),
    }
    const camp = s.campaign_id ?? '_'
    setsByCampaign.set(camp, [...(setsByCampaign.get(camp) ?? []), node])
    baseByCampaign.set(camp, addBase(baseByCampaign.get(camp) ?? ZERO, base))
  }

  const goals = new Map<string, { g: string[]; d: string[] }>()
  for (const s of adsets) {
    const cur = goals.get(s.campaign_id ?? '_') ?? { g: [], d: [] }
    if (s.optimization_goal) cur.g.push(s.optimization_goal)
    if (s.destination_type) cur.d.push(s.destination_type)
    goals.set(s.campaign_id ?? '_', cur)
  }
  const withKind = (list: StructNode[] | undefined, kind: Kind): StructNode[] =>
    (list ?? []).map((n) => ({ ...n, kind, children: n.children ? withKind(n.children, kind) : undefined }))

  return sortNodes(
    campaigns.map((c) => {
      const cb = baseByCampaign.get(c.id)
      let kind = classifyCampaign(c.objective, goals.get(c.id)?.g, goals.get(c.id)?.d)
      // Mesmo critério da Visão geral: "vendas" sem compra/visita ao site e com conversas = mensagens.
      if (kind === 'sales' && cb && cb.purchases === 0 && cb.landingViews === 0 && cb.conversations >= 3) kind = 'messages'
      return {
      id: c.id,
      level: 'campaign' as const,
      name: (c.name || c.id).slice(0, 160),
      status: c.effective_status ?? 'UNKNOWN',
      budget: budgetOf(c),
      start: c.start_time ?? null,
      end: c.stop_time ?? null,
      objective: c.objective ?? null,
      kind,
      accountId: actId,
      metrics: finalize(baseByCampaign.get(c.id) ?? ZERO),
      children: withKind(sortNodes(setsByCampaign.get(c.id) ?? []), kind),
      }
    }),
  )
}

/** Ativos primeiro, depois maior gasto. */
function sortNodes(list: StructNode[]): StructNode[] {
  return list.sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.metrics.spend - a.metrics.spend || a.name.localeCompare(b.name, 'pt-BR'))
}

/** Status atual (sem métricas) — barato, para o "ao vivo". */
export async function fetchStatuses(token: string, actId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const edges = ['campaigns', 'adsets', 'ads'] as const
  const lists = await Promise.all(edges.map((e) => listAll<{ id: string; effective_status?: string }>(`${G()}/${actId}/${e}?${authParams(token, { fields: 'id,effective_status', limit: '500' })}`, 4)))
  for (const list of lists) for (const r of list) out[r.id] = r.effective_status ?? 'UNKNOWN'
  return out
}
