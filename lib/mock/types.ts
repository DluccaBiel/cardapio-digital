/**
 * Tipos da camada de demonstração visual.
 * IMPORTANTE: todos os dados em `lib/mock/data.ts` são FICTÍCIOS e servem
 * apenas para a fase visual. Nenhuma chamada ao Supabase é feita por aqui.
 */

export type Situation = 'ativo' | 'onboarding' | 'stand_by' | 'churn'

export type MockTag = {
  id: string
  name: string
  color: string
}

export type MockClient = {
  id: string
  name: string
  segment: string
  situation: Situation
  tags: MockTag[]
  /** Dados da Meta: ok · empty (nenhuma entrega no período) · error (não consegui ler; motivo em dataError). */
  dataState?: 'ok' | 'empty' | 'error'
  dataError?: string | null
  /** Gasto no mês corrente (R$) — soma das contas acompanhadas. */
  spendMonth: number
  /** Gasto de ontem (R$) — linha secundária da coluna. */
  spendYesterday: number
  /** Saldo consolidado; null quando não há conta vinculada. */
  balance: number | null
  /** Dias estimados de saldo (negativo = conta devedora). */
  daysLeft: number | null
  termination: string | null
  lastChange: string
  alert: boolean
  pixPaidAt: string | null
  pixAmount: number | null
  campaignState: 'nao_definido' | 'planejamento' | 'ativo' | 'pausado' | 'encerrado'
  routine: string[]
  creativeStatus: 'nao_definido' | 'em_producao' | 'estatico_pronto' | 'video_pronto' | 'em_aprovacao'
  deliveryState: 'pendente' | 'estatico_pronto' | 'video_pronto' | 'sem_criativo' | 'entregue'
  editor: string
  /** Destaque vermelho no ícone de nota (pendência de rotina). */
  notePending: boolean
  /** ROAS do mês (faturamento ÷ gasto) — dados reais da Meta. */
  roas?: number | null
  /** Quantas contas de anúncio entram na soma. */
  accountsCount?: number
  /** Saúde (bolinha): risk vermelho · ok verde · unlinked azul (conta sem cliente) · none cinza. */
  health?: 'risk' | 'ok' | 'unlinked' | 'none'
  healthReason?: string
  /** Forma de abastecimento das contas acompanhadas: pix (pré-paga) · card · mixed (as duas) · unknown. */
  funding?: 'pix' | 'card' | 'mixed' | 'unknown'
  /** Pós-paga (cartão): gasto ainda não cobrado no cartão — não é dívida. */
  unbilled?: number
  /** Gasto médio por dia (últimos 7 dias completos). */
  dailySpend?: number
  /** Só campanhas de vendas com compras do pixel (mês). */
  salesSpend?: number
  salesRevenue?: number
  purchases?: number
  /** Custo por resultado (compra) = gasto em vendas ÷ compras do pixel. */
  costPerResult?: number | null
  /** Ticket médio = valor de conversão ÷ compras do pixel (campanhas de vendas). */
  ticket?: number | null
  /** Contas marcadas como Pix mas pós-pagas na Meta (pagamento manual): valor a pagar. */
  pixDue?: number
  /** Contas do cliente com a forma de pagamento (Meta x correção manual) — para corrigir Pix/cartão. */
  fundingAccounts?: { id: string; name: string; meta: 'pix' | 'card' | 'unknown'; override: 'pix' | 'card' | null }[]
  /** Resultados por campanha conforme o objetivo (vendas, conversas, perfil, tráfego…). */
  campaigns?: import('../reports/campaign-results').CampaignSummary[]
  /** Conjuntos de anúncios ativos (campanhas rodando). */
  activeAdsets?: number
  /** Algum conjunto ativo sem data de término. */
  runsContinuously?: boolean
}

export type MockAdAccount = {
  /** Motivo de a Meta não ter sido lida por completo na última sincronização (null = ok). */
  syncError?: string | null
  id: string
  externalId: string
  name: string | null
  status: 'Ativa' | 'Pausada' | 'Desativada' | 'Pendente'
  type: 'Pré-paga' | 'Cartão'
  balance: number
  /** Cartão (pós-paga): gasto ainda não cobrado — não é dívida. */
  unbilled?: number
  /** O que a Meta informa e a correção manual do painel (null = sem correção). */
  fundingMeta?: 'pix' | 'card' | 'unknown'
  fundingOverride?: 'pix' | 'card' | null
  spendTotal: number
  lastSync: string
  watched: boolean
  clientId: string | null
  clientName: string | null
  timezone: string
  starred: boolean
  /** BM dona da conta (contas de clientes compartilhadas) — só nos dados reais. */
  ownerBusinessName?: string | null
}

export type MockCreative = {
  id: string
  label: string
  purchases: number
  gradient: string
}

export type MockReportDraft = {
  clientId: string
  clientName: string
  clientSituation: string
  periodLabel: string
  previousPeriodLabel: string
  compare: boolean
  blocks: { general: boolean; byObjective: boolean; topCreatives: boolean; balance: boolean }
  metrics: {
    investment: number
    investmentDelta: number
    reach: number
    reachDelta: number
    purchases: number
    purchasesDelta: number
    costPerPurchase: number
    costPerPurchaseDelta: number
    revenue: number
    roas: number
    impressions: number
    clicks: number
    ctr: number
    cpm: number
    frequency: number
    balance: number
    balanceDays: number
  }
  creatives: MockCreative[]
  whatsappText: string
}

export type MockWorkspace = {
  name: string
  slug: string
}
