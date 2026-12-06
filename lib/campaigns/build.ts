/**
 * Onboard de campanhas — funções PURAS (servidor e navegador).
 * Modelo (estrutura) + escolhas do lançamento → parâmetros da Marketing API. Tudo nasce PAUSADO.
 */

export type Kind = 'trafego' | 'vendas' | 'engajamento'
/** site = página/loja · whatsapp = conversa no WhatsApp · post = interação com a publicação. */
export type Destination = 'site' | 'whatsapp' | 'post'

export type Structure = {
  objective: 'OUTCOME_TRAFFIC' | 'OUTCOME_SALES' | 'OUTCOME_ENGAGEMENT'
  destination: Destination
  /** campanha = orçamento na campanha (CBO) · conjunto = orçamento no conjunto. */
  budgetMode: 'campanha' | 'conjunto'
  optimizationGoal: string
  billingEvent: string
  destinationType: string | null
  /** Evento do pixel (vendas). */
  customEvent: string | null
  cta: string
  specialAdCategories: string[]
  /** Público copiado (sem públicos personalizados, que são de outra conta). */
  targeting: Record<string, unknown>
  message: string
  headline: string
}

export const KIND_LABEL: Record<Kind, string> = { trafego: 'Tráfego', vendas: 'Vendas', engajamento: 'Engajamento' }
export const DEST_LABEL: Record<Destination, string> = { site: 'Site / loja', whatsapp: 'WhatsApp', post: 'Interação no post' }
export const OBJECTIVE_KIND: Record<Structure['objective'], Kind> = { OUTCOME_TRAFFIC: 'trafego', OUTCOME_SALES: 'vendas', OUTCOME_ENGAGEMENT: 'engajamento' }

export const CTA_OPTIONS = [
  ['LEARN_MORE', 'Saiba mais'],
  ['SHOP_NOW', 'Comprar agora'],
  ['ORDER_NOW', 'Pedir agora'],
  ['SIGN_UP', 'Cadastre-se'],
  ['CONTACT_US', 'Fale conosco'],
  ['BOOK_TRAVEL', 'Reservar'],
  ['GET_OFFER', 'Obter oferta'],
  ['WHATSAPP_MESSAGE', 'Enviar mensagem (WhatsApp)'],
] as const

const BASE_TARGETING = { geo_locations: { countries: ['BR'] }, age_min: 18, age_max: 65, targeting_automation: { advantage_audience: 1 } }

/** Boas práticas Undercut: estruturas prontas (Advantage+ público e posicionamentos, lance de menor custo). */
export const PRESETS: { id: string; kind: Kind; name: string; hint: string; structure: Structure }[] = [
  {
    id: 'preset:trafego-site',
    kind: 'trafego',
    name: 'Tráfego para o site',
    hint: 'Otimiza para visualização da página (quem realmente abre o site).',
    structure: { objective: 'OUTCOME_TRAFFIC', destination: 'site', budgetMode: 'conjunto', optimizationGoal: 'LANDING_PAGE_VIEWS', billingEvent: 'IMPRESSIONS', destinationType: 'WEBSITE', customEvent: null, cta: 'LEARN_MORE', specialAdCategories: [], targeting: BASE_TARGETING, message: '', headline: '' },
  },
  {
    id: 'preset:trafego-whatsapp',
    kind: 'trafego',
    name: 'Tráfego para o WhatsApp',
    hint: 'Cliques que abrem conversa no WhatsApp da página.',
    structure: { objective: 'OUTCOME_TRAFFIC', destination: 'whatsapp', budgetMode: 'conjunto', optimizationGoal: 'LINK_CLICKS', billingEvent: 'IMPRESSIONS', destinationType: 'WHATSAPP', customEvent: null, cta: 'WHATSAPP_MESSAGE', specialAdCategories: [], targeting: BASE_TARGETING, message: '', headline: '' },
  },
  {
    id: 'preset:vendas-site',
    kind: 'vendas',
    name: 'Vendas no site (pixel)',
    hint: 'Otimiza para compras registradas pelo pixel da conta.',
    structure: { objective: 'OUTCOME_SALES', destination: 'site', budgetMode: 'campanha', optimizationGoal: 'OFFSITE_CONVERSIONS', billingEvent: 'IMPRESSIONS', destinationType: 'WEBSITE', customEvent: 'PURCHASE', cta: 'SHOP_NOW', specialAdCategories: [], targeting: BASE_TARGETING, message: '', headline: '' },
  },
  {
    id: 'preset:engajamento-post',
    kind: 'engajamento',
    name: 'Engajamento no post',
    hint: 'Curtidas, comentários e compartilhamentos — ótimo com posts do Instagram.',
    structure: { objective: 'OUTCOME_ENGAGEMENT', destination: 'post', budgetMode: 'conjunto', optimizationGoal: 'POST_ENGAGEMENT', billingEvent: 'IMPRESSIONS', destinationType: 'ON_POST', customEvent: null, cta: 'LEARN_MORE', specialAdCategories: [], targeting: BASE_TARGETING, message: '', headline: '' },
  },
  {
    id: 'preset:engajamento-whatsapp',
    kind: 'engajamento',
    name: 'Mensagens no WhatsApp',
    hint: 'Otimiza para conversas iniciadas (o mais usado em negócio local).',
    structure: { objective: 'OUTCOME_ENGAGEMENT', destination: 'whatsapp', budgetMode: 'conjunto', optimizationGoal: 'CONVERSATIONS', billingEvent: 'IMPRESSIONS', destinationType: 'WHATSAPP', customEvent: null, cta: 'WHATSAPP_MESSAGE', specialAdCategories: [], targeting: BASE_TARGETING, message: '', headline: '' },
  },
]

// ---------- copiar a estrutura de uma campanha existente ----------

export type SourceCampaign = { objective?: string; special_ad_categories?: string[]; daily_budget?: string; lifetime_budget?: string }
export type SourceAdset = { optimization_goal?: string; billing_event?: string; destination_type?: string; targeting?: Record<string, any>; promoted_object?: Record<string, any> }
export type SourceCreative = { call_to_action_type?: string; body?: string; title?: string; object_story_spec?: Record<string, any> }

/** Tira do público o que só vale na conta de origem (públicos personalizados) e campos só de leitura. */
export function portableTargeting(t: Record<string, any> | undefined): Record<string, unknown> {
  if (!t || typeof t !== 'object') return BASE_TARGETING
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(t)) {
    if (/custom_audiences|connections|friends_of_connections|^targeting_optimization$|^brand_safety/.test(k)) continue
    out[k] = v
  }
  if (!out.geo_locations) out.geo_locations = BASE_TARGETING.geo_locations
  return out
}

function destinationOf(destinationType: string | undefined, objective: Structure['objective']): Destination {
  const d = (destinationType ?? '').toUpperCase()
  if (d.includes('WHATSAPP') || d === 'MESSENGER' || d === 'MESSAGING_INSTAGRAM_DIRECT_WHATSAPP') return 'whatsapp'
  if (d === 'ON_POST' || d === 'ON_PAGE' || d === 'ON_VIDEO') return 'post'
  if (objective === 'OUTCOME_ENGAGEMENT' && !d) return 'post'
  return 'site'
}

/** Campanha + 1º conjunto + 1º criativo da Meta → modelo. Erro em texto simples se o objetivo não é suportado. */
export function structureFrom(c: SourceCampaign, s: SourceAdset | undefined, cr: SourceCreative | undefined): Structure | { error: string } {
  const objective = c.objective as Structure['objective']
  if (!(objective in OBJECTIVE_KIND)) return { error: `O objetivo "${c.objective ?? '?'}" ainda não é suportado. Use campanhas de Tráfego, Vendas ou Engajamento.` }
  if (!s) return { error: 'A campanha não tem conjunto de anúncios para copiar.' }
  const destination = destinationOf(s.destination_type, objective)
  const spec = cr?.object_story_spec ?? {}
  const link = spec.link_data ?? spec.video_data ?? {}
  return {
    objective,
    destination,
    budgetMode: c.daily_budget || c.lifetime_budget ? 'campanha' : 'conjunto',
    optimizationGoal: s.optimization_goal ?? 'LINK_CLICKS',
    billingEvent: s.billing_event ?? 'IMPRESSIONS',
    destinationType: s.destination_type ?? null,
    customEvent: s.promoted_object?.custom_event_type ?? (objective === 'OUTCOME_SALES' ? 'PURCHASE' : null),
    cta: cr?.call_to_action_type ?? link.call_to_action?.type ?? (destination === 'whatsapp' ? 'WHATSAPP_MESSAGE' : 'LEARN_MORE'),
    specialAdCategories: (c.special_ad_categories ?? []).filter((x) => x && x !== 'NONE'),
    targeting: portableTargeting(s.targeting),
    message: String(cr?.body ?? link.message ?? '').slice(0, 2000),
    headline: String(cr?.title ?? link.name ?? link.title ?? '').slice(0, 200),
  }
}

// ---------- lançamento ----------

export type Creative =
  | { type: 'instagram'; mediaId: string; label: string }
  | { type: 'image'; hash: string; label: string }
  | { type: 'video'; videoId: string; thumb: string; label: string }

export type Launch = {
  name: string
  dailyBudget: number // reais
  pageId: string
  igUserId: string | null
  pixelId: string | null
  link: string | null
  message: string
  headline: string
  cta: string
  /** null = mantém o público do modelo. */
  geo: { kind: 'brasil' } | { kind: 'cidade'; key: string; radiusKm: number } | null
  ageMin: number
  ageMax: number
}

const cents = (reais: number) => String(Math.round(reais * 100))

/** O que falta para lançar (texto simples) ou null. */
export function launchProblem(st: Structure, l: Launch, creatives: Creative[]): string | null {
  if (!l.name.trim()) return 'Dê um nome à campanha.'
  if (!(l.dailyBudget >= 6)) return 'O orçamento diário mínimo é R$ 6,00.'
  if (!/^\d{5,25}$/.test(l.pageId)) return 'Escolha a página do Facebook do cliente.'
  if (!creatives.length) return 'Escolha pelo menos um criativo.'
  if (creatives.length > 10) return 'No máximo 10 criativos por campanha.'
  if (st.objective === 'OUTCOME_SALES' && !l.pixelId) return 'Campanha de vendas precisa do pixel da conta.'
  if (st.destination === 'site' && !/^https:\/\/[^\s]+\.[^\s]+/.test(l.link ?? '')) return 'Informe o link do site (começando com https://).'
  if (creatives.some((c) => c.type === 'instagram') && !l.igUserId) return 'Esta página não tem Instagram ligado: use imagem ou vídeo.'
  if (l.ageMin < 13 || l.ageMax > 65 || l.ageMin > l.ageMax) return 'Faixa de idade inválida.'
  return null
}

export function campaignParams(st: Structure, l: Launch): Record<string, unknown> {
  return {
    name: l.name.slice(0, 200),
    objective: st.objective,
    status: 'PAUSED',
    buying_type: 'AUCTION',
    special_ad_categories: st.specialAdCategories,
    ...(st.budgetMode === 'campanha'
      ? { daily_budget: cents(l.dailyBudget), bid_strategy: 'LOWEST_COST_WITHOUT_CAP' }
      : { is_adset_budget_sharing_enabled: false }),
  }
}

export function targetingFor(st: Structure, l: Launch): Record<string, unknown> {
  const t: Record<string, unknown> = { ...st.targeting, age_min: l.ageMin, age_max: l.ageMax }
  if (l.geo?.kind === 'brasil') t.geo_locations = { countries: ['BR'] }
  if (l.geo?.kind === 'cidade') t.geo_locations = { cities: [{ key: l.geo.key, radius: Math.min(80, Math.max(17, Math.round(l.geo.radiusKm))), distance_unit: 'kilometer' }] }
  // Advantage+ público exige idade mínima ≤ 25 e máxima 65; fora disso, desliga.
  if ((t.targeting_automation as any)?.advantage_audience === 1 && (l.ageMax < 65 || l.ageMin > 25)) t.targeting_automation = { advantage_audience: 0 }
  return t
}

export function adsetParams(st: Structure, l: Launch, campaignId: string, now = new Date()): Record<string, unknown> {
  const promoted =
    st.objective === 'OUTCOME_SALES' ? { pixel_id: l.pixelId, custom_event_type: st.customEvent ?? 'PURCHASE' }
    : st.destination === 'whatsapp' || st.destination === 'post' ? { page_id: l.pageId }
    : undefined
  return {
    name: `${l.name} · Conjunto`.slice(0, 200),
    campaign_id: campaignId,
    status: 'PAUSED',
    billing_event: st.billingEvent,
    optimization_goal: st.optimizationGoal,
    destination_type: st.destinationType ?? undefined,
    promoted_object: promoted,
    targeting: targetingFor(st, l),
    start_time: new Date(now.getTime() + 10 * 60_000).toISOString(),
    ...(st.budgetMode === 'conjunto' ? { daily_budget: cents(l.dailyBudget), bid_strategy: 'LOWEST_COST_WITHOUT_CAP' } : {}),
  }
}

const WHATSAPP_LINK = 'https://api.whatsapp.com/send'

function callToAction(st: Structure, l: Launch): Record<string, unknown> | undefined {
  if (st.destination === 'post') return undefined
  if (st.destination === 'whatsapp') return { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } }
  return { type: l.cta || st.cta, value: { link: l.link } }
}

/** Um criativo por item. Post do Instagram vira anúncio do próprio post (mantém curtidas e comentários). */
export function creativeParams(st: Structure, l: Launch, c: Creative, i: number): Record<string, unknown> {
  const name = `${l.name} · Criativo ${i + 1}`.slice(0, 200)
  const cta = callToAction(st, l)
  const ig = l.igUserId ? { instagram_user_id: l.igUserId } : {}
  if (c.type === 'instagram') return { name, object_id: l.pageId, ...ig, source_instagram_media_id: c.mediaId, ...(cta ? { call_to_action: cta } : {}) }
  const link = st.destination === 'whatsapp' ? WHATSAPP_LINK : l.link ?? undefined
  if (c.type === 'image') {
    const spec = st.destination === 'post'
      ? { page_id: l.pageId, ...ig, photo_data: { image_hash: c.hash, caption: l.message } }
      : { page_id: l.pageId, ...ig, link_data: { image_hash: c.hash, link, message: l.message, name: l.headline || undefined, call_to_action: cta } }
    return { name, object_story_spec: spec }
  }
  return {
    name,
    object_story_spec: { page_id: l.pageId, ...ig, video_data: { video_id: c.videoId, image_url: c.thumb, message: l.message, title: l.headline || undefined, ...(cta ? { call_to_action: cta } : {}) } },
  }
}

export function adParams(l: Launch, adsetId: string, creativeId: string, i: number): Record<string, unknown> {
  return { name: `${l.name} · Anúncio ${i + 1}`.slice(0, 200), adset_id: adsetId, creative: { creative_id: creativeId }, status: 'PAUSED' }
}

/** Link do Gerenciador de Anúncios já filtrado na campanha. */
export const adsManagerUrl = (actDigits: string, campaignId: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${actDigits}&selected_campaign_ids=${campaignId}`
