/** Dados reais da Meta para o painel público do cliente. SOMENTE servidor. */
import { unstable_cache } from 'next/cache'
import { addBase, fetchAccountSeries, fetchStructure, finalize, ZERO, type Metrics } from '../meta/insights'
import { accountTokens } from '../meta/tokens'
import { nodeResult, type Kind } from '../reports/campaign-results'
import { createAdminClient } from '../supabaseAdmin'
import { panelLinkId } from './link'
import { nextSteps, type PanelAd, type PanelCampaign, type Step } from './next-steps'
import { shiftDay, type PanelRange } from './range'

export type PanelLink = { id: string; workspaceId: string; clientId: string; clientName: string }
export type KindTotal = { kind: Kind; campaigns: number; result: number; cost: number | null; spend: number; revenue: number }
export type PanelData = {
  current: Metrics
  previous: Metrics
  days: { date: string; spend: number; clicks: number }[]
  kinds: KindTotal[]
  campaigns: PanelCampaign[]
  ads: PanelAd[]
  steps: Step[]
  partial: boolean
  at: string
}

/** Link válido e não cancelado, de cliente não arquivado e workspace ativo. */
export async function resolvePanel(token: string): Promise<PanelLink | null> {
  const id = panelLinkId(token)
  if (!id) return null
  const db = createAdminClient()
  const { data: link } = await db.from('client_panel_links').select('id, workspace_id, client_id').eq('id', id).is('revoked_at', null).maybeSingle()
  if (!link) return null
  const [{ data: client }, { data: ws }] = await Promise.all([
    db.from('clients').select('name').eq('workspace_id', link.workspace_id).eq('id', link.client_id).is('archived_at', null).maybeSingle(),
    db.from('workspaces').select('id').eq('id', link.workspace_id).is('deleted_at', null).maybeSingle(),
  ])
  return client && ws ? { id: link.id, workspaceId: link.workspace_id, clientId: link.client_id, clientName: client.name } : null
}

async function load(workspaceId: string, clientId: string, r: PanelRange): Promise<PanelData> {
  const db = createAdminClient()
  const { data: rows, error } = await db
    .from('ad_accounts')
    .select('id, external_account_id, meta_business_id, is_watched')
    .eq('workspace_id', workspaceId)
    .eq('client_id', clientId)
    .eq('platform', 'meta')
  if (error) throw new Error('contas')
  const watched = (rows ?? []).filter((a) => a.is_watched)
  const accounts = watched.length ? watched : rows ?? []
  if (!accounts.length) throw new Error('sem contas')
  const tokenFor = await accountTokens(workspaceId)

  let cur = { ...ZERO }
  let prev = { ...ZERO }
  const byDay = new Map<string, { spend: number; clicks: number }>()
  const campaigns: PanelCampaign[] = []
  const ads: PanelAd[] = []
  let ok = 0
  await Promise.all(
    accounts.map(async (a) => {
      const token = tokenFor(a)
      if (!token) return
      try {
        const [c, p, tree] = await Promise.all([
          fetchAccountSeries(token, a.external_account_id, r.since, r.until),
          fetchAccountSeries(token, a.external_account_id, r.prevSince, r.prevUntil),
          fetchStructure(token, a.external_account_id, r.since, r.until),
        ])
        cur = addBase(cur, c.totals)
        prev = addBase(prev, p.totals)
        for (const d of c.days) {
          const x = byDay.get(d.date) ?? { spend: 0, clicks: 0 }
          byDay.set(d.date, { spend: x.spend + d.spend, clicks: x.clicks + d.linkClicks })
        }
        for (const camp of tree) {
          const kind = camp.kind ?? 'other'
          const active = camp.status === 'ACTIVE'
          if (!active && camp.metrics.spend <= 0) continue
          campaigns.push({ id: camp.id, name: camp.name, active, kind, metrics: camp.metrics })
          for (const set of camp.children ?? [])
            for (const ad of set.children ?? [])
              if (ad.metrics.spend > 0 || ad.status === 'ACTIVE') {
                const { result, cost } = nodeResult(kind, ad.metrics)
                ads.push({ id: ad.id, name: ad.name, campaign: camp.name, kind, active: ad.status === 'ACTIVE', thumbnail: ad.thumbnail ?? null, result, cost, metrics: ad.metrics })
              }
        }
        ok += 1
      } catch {
        // conta fora do ar: o painel mostra as demais e avisa
      }
    }),
  )
  if (!ok) throw new Error('meta')

  const days: PanelData['days'] = []
  for (let d = r.since; d <= r.until; d = shiftDay(d, 1)) days.push({ date: d, ...(byDay.get(d) ?? { spend: 0, clicks: 0 }) })
  campaigns.sort((a, b) => b.metrics.spend - a.metrics.spend)
  const kinds: KindTotal[] = []
  for (const kind of Array.from(new Set(campaigns.filter((c) => c.metrics.spend > 0).map((c) => c.kind)))) {
    const list = campaigns.filter((c) => c.kind === kind && c.metrics.spend > 0)
    const spend = list.reduce((t, c) => t + c.metrics.spend, 0)
    const result = list.reduce((t, c) => t + nodeResult(kind, c.metrics).result, 0)
    kinds.push({ kind, campaigns: list.length, spend, result, cost: result > 0 ? (spend / result) * (kind === 'awareness' ? 1000 : 1) : null, revenue: kind === 'sales' ? list.reduce((t, c) => t + c.metrics.revenue, 0) : 0 })
  }
  kinds.sort((a, b) => b.spend - a.spend)
  const current = finalize(cur)
  const previous = finalize(prev)
  const steps = nextSteps({ current, previous, campaigns, ads, days: r.days })

  // Melhores criativos: os que mais trouxeram resultado dentro do próprio objetivo.
  const bestByKind = new Map<Kind, number>()
  for (const a of ads) bestByKind.set(a.kind, Math.max(bestByKind.get(a.kind) ?? 0, a.result))
  const score = (a: PanelAd) => (bestByKind.get(a.kind) ? a.result / bestByKind.get(a.kind)! : 0)
  const top = ads.filter((a) => a.metrics.spend > 0).sort((a, b) => score(b) - score(a) || b.metrics.spend - a.metrics.spend).slice(0, 8)
  return { current, previous, days, kinds, campaigns: campaigns.slice(0, 30), ads: top, steps, partial: ok < accounts.length, at: new Date().toISOString() }
}

/** Guarda o resultado por 10 minutos (o link é público e a Meta limita consultas). Falha não fica guardada. */
export function loadPanel(link: PanelLink, r: PanelRange): Promise<PanelData> {
  return unstable_cache(() => load(link.workspaceId, link.clientId, r), ['painel-cliente-v1', link.id, r.since, r.until], { revalidate: 600 })()
}
