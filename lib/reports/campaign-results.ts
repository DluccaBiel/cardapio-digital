/**
 * Resultados POR CAMPANHA conforme o objetivo — funções PURAS (servidor e navegador).
 *
 *   vendas      → compras do pixel, faturamento, ROAS, ticket médio, custo por compra
 *   mensagens   → conversas iniciadas, custo por conversa, cliques, CTR, engajamentos
 *   perfil      → visitas ao perfil, custo por visita, cliques, engajamentos
 *   tráfego     → visitas ao site/cliques, CPC, CTR, engajamentos
 *   engajamento → engajamentos, custo por engajamento, cliques
 *
 * A classificação usa o objetivo da campanha + metas/destinos dos conjuntos (classifyCampaign):
 * uma campanha de "Engajamento" com destino WhatsApp/Direct conta como MENSAGENS.
 */
import { KIND_LABEL, classifyCampaign, metricsOf, refineKind, resultOf, type Kind, type Raw } from './blocks'

export type CampaignSummary = {
  id: string
  name: string
  kind: Kind
  spend: number
  result: number
  revenue: number
  impressions: number
  reach: number
  clicks: number
  linkClicks: number
  engagements: number
  conversations: number
  profileVisits: number
  landingViews: number
  purchases: number
}

export type CampaignInsightRow = Raw & { campaign_id?: string; campaign_name?: string; objective?: string }
export type AdsetGoal = { campaign_id?: string; optimization_goal?: string; destination_type?: string }

const r2 = (n: number) => Math.round(n * 100) / 100

/** Linhas de insights por campanha (level=campaign) → resumo por campanha, maior gasto primeiro. */
export function summarizeCampaigns(rows: CampaignInsightRow[], adsets: AdsetGoal[] = [], max = 40): CampaignSummary[] {
  const goals = new Map<string, { g: string[]; d: string[] }>()
  for (const s of adsets) {
    if (!s.campaign_id) continue
    const cur = goals.get(s.campaign_id) ?? { g: [], d: [] }
    if (s.optimization_goal) cur.g.push(s.optimization_goal)
    if (s.destination_type) cur.d.push(s.destination_type)
    goals.set(s.campaign_id, cur)
  }
  const out: CampaignSummary[] = []
  for (const r of rows) {
    const id = String(r.campaign_id ?? '')
    if (!id) continue
    const gd = goals.get(id)
    const kind = refineKind(classifyCampaign(r.objective, gd?.g, gd?.d), r)
    const m = metricsOf(r)
    const { result, revenue } = resultOf(kind, r)
    const spend = Number(r.spend ?? 0) || 0
    if (spend <= 0 && result <= 0) continue
    out.push({
      id,
      name: String(r.campaign_name || id).slice(0, 160),
      kind,
      spend: r2(spend),
      result: Math.round(result),
      revenue: r2(revenue),
      impressions: m.impressions,
      reach: m.reach,
      clicks: m.clicks,
      linkClicks: m.linkClicks,
      engagements: m.engagements,
      conversations: m.conversations,
      profileVisits: m.profileVisits,
      landingViews: m.landingViews,
      purchases: m.purchases,
    })
  }
  return out.sort((a, b) => b.spend - a.spend).slice(0, max)
}

/** Aceita só o formato esperado (vem do banco como jsonb). */
export function parseCampaignResults(v: unknown): CampaignSummary[] {
  if (!Array.isArray(v)) return []
  return v.filter((c): c is CampaignSummary => !!c && typeof c === 'object' && typeof (c as CampaignSummary).id === 'string' && typeof (c as CampaignSummary).kind === 'string')
}

const NUM_KEYS = ['spend', 'result', 'revenue', 'impressions', 'reach', 'clicks', 'linkClicks', 'engagements', 'conversations', 'profileVisits', 'landingViews', 'purchases'] as const

export type KindTotal = Omit<CampaignSummary, 'id' | 'name'> & { campaigns: number }

/** Soma por tipo de campanha (para a coluna da Visão geral), maior gasto primeiro. */
export function totalsByKind(list: CampaignSummary[]): KindTotal[] {
  const map = new Map<Kind, KindTotal>()
  for (const c of list) {
    const t = map.get(c.kind) ?? ({ kind: c.kind, campaigns: 0, ...Object.fromEntries(NUM_KEYS.map((k) => [k, 0])) } as KindTotal)
    for (const k of NUM_KEYS) t[k] += Number(c[k]) || 0
    t.campaigns += 1
    map.set(c.kind, t)
  }
  return Array.from(map.values()).sort((a, b) => b.spend - a.spend)
}

type Measurable = Pick<CampaignSummary, 'kind' | 'spend' | 'result' | 'revenue' | 'impressions' | 'reach' | 'clicks' | 'linkClicks' | 'engagements' | 'conversations' | 'profileVisits' | 'landingViews' | 'purchases'>

/** Custo por resultado (alcance: custo por mil pessoas). */
export function costPerResult(c: Measurable): number | null {
  if (c.result <= 0 || c.spend <= 0) return null
  return r2((c.spend / c.result) * (c.kind === 'awareness' ? 1000 : 1))
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const int = (n: number) => Math.round(n).toLocaleString('pt-BR')
const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

export type Detail = { label: string; value: string; strong?: boolean }

/** Resultado principal em uma linha: "120 conversas iniciadas · R$ 3,20 por conversa". */
export function headline(c: Measurable): { result: string; cost: string | null; label: string } {
  const lbl = KIND_LABEL[c.kind]
  const cost = costPerResult(c)
  return { result: int(c.result), cost: cost == null ? null : brl(cost), label: lbl.result }
}

/** Métricas que importam para o tipo da campanha (na ordem em que aparecem na tela). */
export function detailsOf(c: Measurable): Detail[] {
  const lbl = KIND_LABEL[c.kind]
  const cost = costPerResult(c)
  const ctr = c.impressions > 0 ? (c.linkClicks / c.impressions) * 100 : 0
  const cpc = c.linkClicks > 0 ? c.spend / c.linkClicks : 0
  const main: Detail[] = [
    { label: lbl.result, value: int(c.result), strong: true },
    { label: lbl.cost, value: cost == null ? '—' : brl(cost), strong: true },
  ]
  const clicks: Detail[] = [
    { label: 'Cliques no link', value: c.linkClicks ? int(c.linkClicks) : '—' },
    { label: 'CPC', value: c.linkClicks ? brl(cpc) : '—' },
    { label: 'CTR', value: c.impressions ? pct(ctr) : '—' },
  ]
  const engagement: Detail = { label: 'Engajamentos', value: c.engagements ? int(c.engagements) : '—' }
  switch (c.kind) {
    case 'sales':
      return [
        ...main,
        { label: 'Faturamento', value: c.revenue ? brl(c.revenue) : '—', strong: true },
        { label: 'ROAS', value: c.spend > 0 && c.revenue > 0 ? `${(c.revenue / c.spend).toFixed(2).replace('.', ',')}x` : '—', strong: true },
        { label: 'Ticket médio', value: c.purchases > 0 ? brl(c.revenue / c.purchases) : '—' },
        ...clicks,
      ]
    case 'messages':
      return [...main, ...clicks, engagement, { label: 'Alcance', value: c.reach ? int(c.reach) : '—' }]
    case 'profile':
      return [...main, ...clicks, engagement, { label: 'Alcance', value: c.reach ? int(c.reach) : '—' }]
    case 'traffic':
      return [...main, ...clicks, { label: 'Visualizações da página', value: c.landingViews ? int(c.landingViews) : '—' }, engagement]
    case 'engagement':
      return [...main, ...clicks, { label: 'Alcance', value: c.reach ? int(c.reach) : '—' }]
    case 'leads':
      return [...main, ...clicks, engagement]
    case 'awareness':
      return [...main, { label: 'Impressões', value: c.impressions ? int(c.impressions) : '—' }, ...clicks]
    default:
      return [...main, ...clicks, engagement]
  }
}

export { KIND_LABEL }
export type { Kind }

/** Resultado de uma linha do gerenciador (campanha/conjunto/anúncio) conforme o tipo da campanha. */
export function nodeResult(
  kind: Kind | undefined,
  m: { spend: number; purchases: number; conversations?: number; profileVisits?: number; engagements?: number; landingViews?: number; linkClicks: number; leads?: number; reach: number },
): { result: number; cost: number | null } {
  const k = kind ?? 'other'
  const result =
    k === 'sales' ? m.purchases
    : k === 'messages' ? m.conversations ?? 0
    : k === 'profile' ? m.profileVisits ?? 0
    : k === 'traffic' ? m.landingViews || m.linkClicks
    : k === 'engagement' ? m.engagements ?? 0
    : k === 'leads' ? m.leads ?? 0
    : k === 'awareness' ? m.reach
    : m.linkClicks
  const cost = result > 0 && m.spend > 0 ? r2((m.spend / result) * (k === 'awareness' ? 1000 : 1)) : null
  return { result, cost }
}

// ============================================================================
// Expectativa de ROAS por conversas iniciadas (campanhas de mensagens/engajamento com WhatsApp/Direct)
// ============================================================================

export type ConvScenario = { key: 'cauteloso' | 'provavel' | 'otimista'; label: string; rate: number; sales: number; revenue: number; roas: number }
export type ConvEstimate = {
  costPerConversation: number | null
  /** Faturamento esperado por conversa = taxa × ticket. */
  valuePerConversation: number
  /** Custo máximo por conversa para empatar (ROAS 1). */
  breakEvenCost: number
  /** Taxa de fechamento mínima para empatar (%). null sem ticket. */
  breakEvenRate: number | null
  scenarios: ConvScenario[]
}

/**
 * ESTIMATIVA (não é venda registrada): conversas × taxa de fechamento × ticket médio ÷ investimento.
 * Três cenários em volta da taxa informada (metade, a própria, 1,5×, limitada a 100%).
 */
export function estimateConversationRoas(spend: number, conversations: number, ticket: number, ratePct: number): ConvEstimate {
  const t = Math.max(0, Number(ticket) || 0)
  const rate = Math.min(100, Math.max(0, Number(ratePct) || 0))
  const conv = Math.max(0, Math.round(Number(conversations) || 0))
  const s = Math.max(0, Number(spend) || 0)
  const cpc = conv > 0 && s > 0 ? r2(s / conv) : null
  const mk = (key: ConvScenario['key'], label: string, r: number): ConvScenario => {
    const rr = Math.min(100, r)
    const sales = Math.round(conv * (rr / 100) * 10) / 10
    const revenue = r2(conv * (rr / 100) * t)
    return { key, label, rate: Math.round(rr * 10) / 10, sales, revenue, roas: s > 0 ? r2(revenue / s) : 0 }
  }
  return {
    costPerConversation: cpc,
    valuePerConversation: r2((rate / 100) * t),
    breakEvenCost: r2((rate / 100) * t),
    breakEvenRate: t > 0 && cpc != null ? Math.round((cpc / t) * 1000) / 10 : null,
    scenarios: [mk('cauteloso', 'Cauteloso', rate / 2), mk('provavel', 'Provável', rate), mk('otimista', 'Otimista', rate * 1.5)],
  }
}
