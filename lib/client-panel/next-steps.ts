/**
 * Próximos passos do painel do cliente — regras simples em cima das métricas (sem IA, sem inventar número).
 * Cada passo diz o que fazer e qual número levou a isso.
 */
import { KIND_LABEL, nodeResult, type Kind } from '../reports/campaign-results'
import type { Metrics } from '../meta/insights'

export type Step = { tone: 'urgent' | 'improve' | 'grow'; title: string; why: string }
export type PanelCampaign = { id: string; name: string; active: boolean; kind: Kind; metrics: Metrics }
export type PanelAd = { id: string; name: string; campaign: string; kind: Kind; active: boolean; thumbnail: string | null; result: number; cost: number | null; metrics: Metrics }

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (n: number, d = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })

export function nextSteps(input: { current: Metrics; previous: Metrics; campaigns: PanelCampaign[]; ads: PanelAd[]; days: number }): Step[] {
  const { current: m, previous: p, campaigns, ads, days } = input
  const out: Step[] = []
  const add = (tone: Step['tone'], title: string, why: string) => void out.push({ tone, title, why })

  if (m.spend <= 0) {
    add(
      'urgent',
      campaigns.some((c) => c.active) ? 'Conferir por que os anúncios não gastaram' : 'Ativar campanhas',
      campaigns.some((c) => c.active) ? 'Há campanha ativa, mas não houve gasto no período. Vale conferir pagamento, orçamento e aprovação dos anúncios.' : 'Não há campanha ativa nem gasto no período escolhido.',
    )
    return out
  }

  for (const c of campaigns.filter((x) => x.active && x.metrics.spend > 0)) {
    const { result } = nodeResult(c.kind, c.metrics)
    if (result === 0 && c.metrics.spend >= Math.max(30, m.spend * 0.15)) {
      add('urgent', `Revisar a campanha “${c.name}”`, `Gastou ${brl(c.metrics.spend)} sem registrar ${KIND_LABEL[c.kind].result.toLowerCase()}. Conferir público, oferta, destino e se o resultado está sendo medido.`)
    }
  }

  const sales = campaigns.filter((c) => c.kind === 'sales')
  const sSpend = sales.reduce((t, c) => t + c.metrics.spend, 0)
  const sRev = sales.reduce((t, c) => t + c.metrics.revenue, 0)
  const sBuy = sales.reduce((t, c) => t + c.metrics.purchases, 0)
  const sClicks = sales.reduce((t, c) => t + c.metrics.linkClicks, 0)
  const sViews = sales.reduce((t, c) => t + c.metrics.landingViews, 0)
  const sCart = sales.reduce((t, c) => t + c.metrics.addToCart, 0)
  const roas = sSpend > 0 ? sRev / sSpend : 0
  if (sBuy > 0 && roas > 0 && roas < 1) add('urgent', 'Rever as campanhas de vendas', `O retorno foi de ${num(roas, 2)}x: entrou menos do que foi investido. Rever oferta, público e página antes de aumentar a verba.`)
  if (sBuy >= 5 && roas >= 3) add('grow', 'Aumentar a verba de vendas aos poucos', `O retorno foi de ${num(roas, 2)}x com ${num(sBuy)} compras. Subir até 20% por vez e acompanhar se o retorno se mantém.`)
  if (sCart >= 10 && sBuy / sCart < 0.2) add('improve', 'Melhorar o fechamento da compra', `${num(sCart)} pessoas colocaram no carrinho e houve ${num(sBuy)} compras. Conferir frete, pagamento e etapas finais, e anunciar para quem parou no carrinho.`)
  if (sClicks >= 50 && sViews > 0 && sViews / sClicks < 0.6) add('improve', 'Deixar a página mais rápida', `De ${num(sClicks)} cliques, só ${num(sViews)} viram a página abrir. Conferir a velocidade no celular.`)

  // Custo por resultado do objetivo com mais gasto, comparado ao período anterior só quando há um objetivo.
  const kinds = Array.from(new Set(campaigns.filter((c) => c.metrics.spend > 0).map((c) => c.kind)))
  if (kinds.length === 1 && p.spend > 0) {
    const kind = kinds[0]!
    const a = nodeResult(kind, m)
    const b = nodeResult(kind, p)
    if (a.cost != null && b.cost != null && a.result >= 5 && b.result >= 5) {
      const change = a.cost / b.cost - 1
      if (change > 0.2) add('urgent', `Baixar o ${KIND_LABEL[kind].cost.toLowerCase()}`, `Subiu ${num(change * 100)}% contra o período anterior: de ${brl(b.cost)} para ${brl(a.cost)}. Testar novos criativos e públicos.`)
      if (change < -0.15 && kind !== 'sales') add('grow', 'Aproveitar o bom momento', `O ${KIND_LABEL[kind].cost.toLowerCase()} caiu ${num(-change * 100)}%, para ${brl(a.cost)}. Dá para testar um pouco mais de verba.`)
    }
  }

  if (m.impressions >= 2000 && m.ctr < 0.8) add('improve', 'Criar anúncios que chamem mais atenção', `A cada 100 vezes que o anúncio apareceu, houve ${num(m.ctr, 2)} clique(s). Testar novos começos de vídeo, imagens e textos.`)
  const freq = m.reach > 0 ? m.impressions / m.reach : 0
  if (days >= 7 && m.reach >= 500 && freq >= 3.5) add('improve', 'Renovar os criativos', `Cada pessoa viu os anúncios ${num(freq, 1)} vezes em média. Anúncio repetido cansa e tende a ficar mais caro.`)

  const active = ads.filter((a) => a.active)
  const best = [...ads].filter((a) => a.result >= 3 && a.cost != null).sort((a, b) => b.result - a.result)[0]
  if (best && m.spend > 0 && best.metrics.spend / m.spend < 0.5) add('grow', `Criar variações de “${best.name}”`, `Foi o criativo com mais ${KIND_LABEL[best.kind].result.toLowerCase()}: ${num(best.result)}, a ${brl(best.cost!)} cada. Repetir a ideia com novas versões.`)
  if (active.length > 0 && active.length < 3) add('improve', 'Testar mais criativos', `Há ${active.length} anúncio(s) ativo(s). Com pelo menos 3, dá para comparar e descobrir o que funciona melhor.`)

  if (!out.length) add('grow', 'Manter e acompanhar', 'Os números do período não mostram nenhum problema claro. Manter a estratégia e acompanhar os próximos dias.')
  const order = { urgent: 0, improve: 1, grow: 2 }
  return out.sort((a, b) => order[a.tone] - order[b.tone]).slice(0, 6)
}
