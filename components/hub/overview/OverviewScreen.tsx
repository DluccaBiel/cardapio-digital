'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  Copy,
  Download,
  FileText,
  GripVertical,
  Info,
  Link2,
  ListFilter,
  Plus,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { currentISOWeek, formatBRL, shortDate, pl } from '@/lib/format'
import type { MockClient, MockTag, Situation } from '@/lib/mock'
import { cn, FieldLabel, Modal, TextInput, TextSelect, Toast, Toggle } from '@/components/hub/ui'
import { useRouter } from 'next/navigation'
import { loadRangeMetricsAction, refreshWatchedAction, syncMetaAction, type RangeMetrics } from '@/app/a/[ws]/meta-actions'
import { computeRange, isDefaultMonth, spToday, type RangePeriod } from '@/lib/overview-range'
import { setClientSituationAction } from '@/app/a/[ws]/visao-geral/actions'
import { daysUntil, HEALTH_COLOR, HEALTH_LABEL, RISK_DAYS } from '@/lib/health'
import { setFundingOverrideAction } from '@/app/a/[ws]/contas/actions'
import { FundingPicker, type FundingValue } from '@/components/hub/FundingPicker'
import { KIND_LABEL, costPerResult as kindCost, detailsOf, totalsByKind, type CampaignSummary } from '@/lib/reports/campaign-results'

/** Sincronização automática ao abrir a Visão geral: no máximo a cada N minutos. */
const AUTO_SYNC_MIN = 5
/** Atualização automática das contas acompanhadas enquanto a tela está aberta. */
const REFRESH_MS = 5 * 60_000

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const DAY = 86_400_000

const SITUATION_LABEL: Record<Situation, string> = { ativo: 'Ativo', onboarding: 'Onboarding', stand_by: 'Stand-by', churn: 'Churn' }
const SITUATION_CHIP: Record<Situation, string> = {
  ativo: 'border-[#34D399]/60 bg-[#111113] text-[#34D399]',
  onboarding: 'border-[#D7141F]/60 bg-[#111113] text-[#F0333D]',
  stand_by: 'border-[#2E2E33] bg-[#111113] text-[#CFCBC4]',
  churn: 'border-[#2E2E33] bg-[#111113] text-[#CFCBC4]',
}
const SITUATION_PILL: Record<Situation, string> = {
  ativo: 'border-[#2E2E33] bg-[#19191C] text-[#34D399]',
  onboarding: 'border-[#D7141F]/50 bg-[#D7141F]/10 text-[#F0333D]',
  stand_by: 'border-[#2E2E33] bg-[#19191C] text-[#CFCBC4]',
  churn: 'border-[#FF6A3D]/45 bg-[#FF6A3D]/10 text-[#FFB199]',
}
const CAMPAIGN_LABEL: Record<string, string> = {
  nao_definido: '— Estado —',
  planejamento: 'Planejamento',
  ativo: 'Ativo',
  pausado: 'Pausado',
  encerrado: 'Encerrado',
}
const CREATIVE_LABEL: Record<string, string> = {
  nao_definido: '— Não definido —',
  em_producao: 'Em produção',
  estatico_pronto: 'Estático pronto',
  video_pronto: 'Vídeo pronto',
  em_aprovacao: 'Em aprovação',
}
const DELIVERY_LABEL: Record<string, string> = {
  pendente: '— Entrega —',
  estatico_pronto: 'Estático pronto',
  video_pronto: 'Vídeo pronto',
  sem_criativo: 'Sem criativo',
  entregue: 'Entregue',
}

type ColumnId =
  | 'client'
  | 'situation'
  | 'tags'
  | 'spend'
  | 'balance'
  | 'roas'
  | 'revenue'
  | 'purchases'
  | 'ticket'
  | 'results'
  | 'cpr'
  | 'termination'
  | 'lastChange'
  | 'pix'
  | 'campaign'
  | 'routine'
  | 'creative'
  | 'delivery'

type SortKey =
  | 'name'
  | 'situation'
  | 'spendMonth'
  | 'balance'
  | 'roas'
  | 'costPerResult'
  | 'salesRevenue'
  | 'purchases'
  | 'ticket'
  | 'dailySpend'
  | 'termination'
  | 'lastChange'
  | 'campaignState'
  | 'creativeStatus'
  | 'deliveryState'
  | 'editor'

const COLUMNS: { id: ColumnId; label: string; width: number; sortKey?: SortKey }[] = [
  { id: 'client', label: 'Cliente', width: 210, sortKey: 'name' },
  { id: 'situation', label: 'Situação', width: 148, sortKey: 'situation' },
  { id: 'tags', label: 'Tags', width: 168 },
  { id: 'spend', label: 'Gasto no mês', width: 148, sortKey: 'spendMonth' },
  { id: 'campaign', label: 'Campanhas', width: 170, sortKey: 'campaignState' },
  { id: 'balance', label: 'Saldo · gasto/dia · dura', width: 236, sortKey: 'balance' },
  { id: 'roas', label: 'ROAS vendas', width: 112, sortKey: 'roas' },
  { id: 'revenue', label: 'Valor de conversão', width: 160, sortKey: 'salesRevenue' },
  { id: 'purchases', label: 'Compras', width: 130, sortKey: 'purchases' },
  { id: 'ticket', label: 'Ticket médio', width: 140, sortKey: 'ticket' },
  { id: 'results', label: 'Resultados por campanha', width: 320 },
  { id: 'cpr', label: 'Custo por resultado', width: 150, sortKey: 'costPerResult' },
  { id: 'termination', label: 'Término', width: 128, sortKey: 'termination' },
  { id: 'lastChange', label: 'Última alteração', width: 140, sortKey: 'lastChange' },
  { id: 'pix', label: 'Status Pix', width: 140 },
  { id: 'routine', label: 'Rotina da semana', width: 240 },
  { id: 'creative', label: 'Status do criativo', width: 190, sortKey: 'creativeStatus' },
  { id: 'delivery', label: 'Entrega / Editor', width: 300, sortKey: 'editor' },
]

/** Modelos de colunas: o escolhido (ou ajustado à mão) fica salvo neste navegador. */
const COLUMN_PRESETS: { key: string; label: string; ids: ColumnId[] | 'all' }[] = [
  { key: 'performance', label: 'Performance', ids: ['client', 'spend', 'results', 'roas', 'revenue', 'purchases', 'ticket', 'cpr', 'balance', 'termination'] },
  { key: 'essencial', label: 'Essencial', ids: ['client', 'situation', 'spend', 'campaign', 'balance', 'termination'] },
  { key: 'operacao', label: 'Operação', ids: ['client', 'situation', 'tags', 'campaign', 'termination', 'lastChange', 'pix', 'routine', 'creative', 'delivery'] },
  { key: 'todas', label: 'Todas', ids: 'all' },
]
const hiddenFor = (key: string): ColumnId[] => {
  const p = COLUMN_PRESETS.find((x) => x.key === key) ?? COLUMN_PRESETS[0]!
  return p.ids === 'all' ? [] : COLUMNS.filter((c) => !(p.ids as ColumnId[]).includes(c.id)).map((c) => c.id)
}

const ROUTINES = [
  { key: 'report', label: 'Relatório', Icon: FileText },
  { key: 'upload', label: 'Upload', Icon: Upload },
  { key: 'ia', label: 'IA', Icon: Sparkles },
  { key: 'share', label: 'Compartilhar', Icon: Share2 },
  { key: 'note', label: 'Nota', Icon: StickyNote },
  { key: 'camera', label: 'Câmera', Icon: Camera },
]

const PERIODS = [
  { key: 'today', label: 'Hoje' },
  { key: 'yesterday', label: 'Ontem' },
  { key: 'last7', label: 'Última semana' },
  { key: 'prev7', label: 'Sem. anterior' },
  { key: 'last30', label: '30 dias' },
  { key: 'custom', label: 'Personalizado' },
]

/** Rótulo no singular para "1 compra", "1 conversa iniciada"… */
const ONE: Record<string, string> = { sales: 'compra', messages: 'conversa iniciada', profile: 'visita ao perfil', traffic: 'visita ao site', engagement: 'engajamento', leads: 'cadastro', awareness: 'pessoa alcançada', other: 'clique' }

function daysSince(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / DAY)
}

function relativeLabel(iso: string) {
  const days = daysSince(iso)
  if (days <= 0) return 'hoje'
  if (days === 1) return 'ontem'
  return `há ${days} dias`
}

function monthShift(iso: string, delta: number) {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + delta)
  return `${date.toISOString().slice(0, 7)}-01`
}

function monthTitle(iso: string) {
  const date = new Date(`${iso}T12:00:00Z`)
  return `${MESES[date.getUTCMonth()]} De ${date.getUTCFullYear()}`
}

export function OverviewScreen({
  initialClients,
  initialTags,
  initialQuery = '',
  workspaceName,
  ws,
  canSync = false,
  canRead = canSync,
  lastSyncedAt = null,
}: {
  initialClients: MockClient[]
  initialTags: MockTag[]
  initialQuery?: string
  workspaceName: string
  /** Sem `ws` (rota /demo): nada é salvo nem sincronizado. */
  ws?: string
  canSync?: boolean
  /** Pode consultar números (período e atualização das contas), mesmo sem poder editar. */
  canRead?: boolean
  lastSyncedAt?: string | null
}) {
  const router = useRouter()
  const week = currentISOWeek()
  const [autoSync, setAutoSync] = useState<'idle' | 'running' | 'done'>('idle')

  // Ao abrir a tela: puxa as contas da Meta (novas contas aparecem no fim, em azul).
  // Evita repetir em menos de AUTO_SYNC_MIN minutos (a Meta limita chamadas).
  useEffect(() => {
    if (!ws || !canRead) return
    const age = lastSyncedAt ? Date.now() - new Date(lastSyncedAt).getTime() : Infinity
    if (age < AUTO_SYNC_MIN * 60_000) return
    let alive = true
    setAutoSync('running')
    // Sem Facebook próprio (ou acesso "só ver"): atualiza só as contas que a pessoa já vê.
    const refreshOnly = () =>
      refreshWatchedAction(ws)
        .then((r) => {
          if (!alive) return
          setAutoSync('done')
          if (r.ok) router.refresh()
        })
        .catch(() => alive && setAutoSync('done'))
    if (!canSync) {
      void refreshOnly()
      return () => {
        alive = false
      }
    }
    syncMetaAction(ws).then((res) => {
      if (!alive) return
      if (!res.ok) return void refreshOnly()
      setAutoSync('done')
      if (res.ok) {
        if (res.created) setToast(`${res.created} ${pl(res.created, 'conta')} ${pl(res.created, 'nova')} da Meta — aparecem no fim da lista, em azul.`)
        router.refresh()
      }
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    if (!ws) return
    let alive = true
    const tick = async () => {
      if (document.hidden) return // aba em segundo plano: espera voltar
      setRefreshing(true)
      if (canRead) {
        const res = await refreshWatchedAction(ws).catch(() => null)
        if (alive && res && !res.ok) setToast(res.error)
        else if (alive && res?.ok && res.errors.length) setToast(`Atualizado com avisos: ${res.errors[0]}`)
      }
      if (!alive) return
      router.refresh()
      setRefreshedAt(new Date())
      setRefreshing(false)
    }
    const id = window.setInterval(tick, REFRESH_MS)
    const onVisible = () => {
      if (!document.hidden && refreshedAtRef.current && Date.now() - refreshedAtRef.current.getTime() > REFRESH_MS) tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, canRead])
  const refreshedAtRef = useRef<Date | null>(null)
  useEffect(() => {
    refreshedAtRef.current = refreshedAt ?? (lastSyncedAt ? new Date(lastSyncedAt) : new Date())
  }, [refreshedAt, lastSyncedAt])

  const openClient = (client: MockClient) => {
    if (!ws) return setLinksFor(client)
    if (client.id.startsWith('conta:')) return router.push(`/a/${ws}/contas`)
    router.push(`/a/${ws}/clientes/${client.id}`)
  }

  const saveSituation = async (client: MockClient, value: Situation) => {
    const before = client.situation
    update(client.id, { situation: value })
    if (!ws || client.id.startsWith('conta:')) return
    const res = await setClientSituationAction(ws, client.id, value)
    if (!res.ok) {
      update(client.id, { situation: before })
      setToast(res.error)
    } else setToast(`${client.name}: ${SITUATION_LABEL[value]} salvo.`)
  }
  const [baseClients, setClients] = useState<MockClient[]>(initialClients)
  // Dados novos do servidor (atualização a cada 5 min) sem perder filtros/ordenação.
  useEffect(() => setClients(initialClients), [initialClients])
  const [tags, setTags] = useState<MockTag[]>(initialTags)
  const [month, setMonth] = useState(() => `${new Date().toISOString().slice(0, 7)}-01`)
  const [query, setQuery] = useState(initialQuery)
  const [situation, setSituation] = useState('')
  const [alertFilter, setAlertFilter] = useState('')
  const [campaign, setCampaign] = useState('')
  const [delivery, setDelivery] = useState('')
  const [editor, setEditor] = useState('')
  const [weekPending, setWeekPending] = useState(false)
  const [period, setPeriod] = useState(ws && canRead ? 'last30' : '') // abre sempre nos últimos 30 dias
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null)
  const [order, setOrder] = useState<ColumnId[]>(COLUMNS.map((column) => column.id))
  const [hidden, setHidden] = useState<ColumnId[]>(() => hiddenFor('performance'))
  const [preset, setPreset] = useState('performance')
  const colsKey = `undercut:overview-cols:${ws ?? 'demo'}`
  const colsLoaded = useRef(false)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(colsKey)
      if (raw) {
        const saved = JSON.parse(raw) as { order?: ColumnId[]; hidden?: ColumnId[]; preset?: string }
        const valid = new Set(COLUMNS.map((c) => c.id))
        if (Array.isArray(saved.hidden)) setHidden(saved.hidden.filter((id) => valid.has(id)))
        if (Array.isArray(saved.order)) {
          const o = saved.order.filter((id) => valid.has(id))
          // Colunas novas entram ao lado da coluna que vem antes delas (não no fim da tabela).
          COLUMNS.forEach((c, i) => {
            if (o.includes(c.id)) return
            const prev = i > 0 ? o.indexOf(COLUMNS[i - 1]!.id) : -1
            o.splice(prev + 1, 0, c.id)
          })
          setOrder(o)
        }
        if (typeof saved.preset === 'string') setPreset(saved.preset)
      }
    } catch {}
    colsLoaded.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!colsLoaded.current) return
    try {
      window.localStorage.setItem(colsKey, JSON.stringify({ order, hidden, preset }))
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, hidden, preset])
  const [dragColumn, setDragColumn] = useState<ColumnId | null>(null)
  const [popover, setPopover] = useState<'filters' | 'columns' | null>(null)
  const [progress, setProgress] = useState(0)
  const [thumb, setThumb] = useState(0.28)
  const [toast, setToast] = useState<string | null>(null)
  const [newClientOpen, setNewClientOpen] = useState(false)
  const [pixFor, setPixFor] = useState<MockClient | null>(null)
  const [tagFor, setTagFor] = useState<MockClient | null>(null)
  const [linksFor, setLinksFor] = useState<MockClient | null>(null)
  const [resultsFor, setResultsFor] = useState<MockClient | null>(null)
  const [fundingFor, setFundingFor] = useState<MockClient | null>(null)

  // ---- Período: recalcula gasto / valor de conversão / compras / ROAS pela data exata ----
  const [customFrom, setCustomFrom] = useState(() => spToday())
  const [customTo, setCustomTo] = useState(() => spToday())
  const [rangeData, setRangeData] = useState<{ key: string; byId: RangeMetrics } | null>(null)
  const [rangeLoading, setRangeLoading] = useState(false)
  const range = useMemo(
    () => computeRange(period as RangePeriod, month, { from: customFrom, to: customTo }),
    [period, month, customFrom, customTo],
  )
  const rangeKey = `${range.since}|${range.until}`
  const useSynced = isDefaultMonth(period as RangePeriod, month) || !ws || !canRead
  useEffect(() => {
    if (useSynced) {
      setRangeData(null)
      return
    }
    let alive = true
    const timer = window.setTimeout(async () => {
      setRangeLoading(true)
      const res = await loadRangeMetricsAction(ws!, range.since, range.until).catch(() => null)
      if (!alive) return
      setRangeLoading(false)
      if (!res) setToast('Não consegui buscar o período na Meta.')
      else if (!res.ok) setToast(res.error)
      else {
        setRangeData({ key: rangeKey, byId: res.byId })
        if (res.errors.length) setToast(`Período carregado com avisos: ${res.errors[0]}`)
      }
    }, 350)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, useSynced, ws, canRead])
  const clients = useMemo(() => {
    if (useSynced || !rangeData || rangeData.key !== rangeKey) return baseClients
    return baseClients.map((client) => {
      const m = rangeData.byId[client.id]
      if (!m) return { ...client, spendMonth: 0, salesSpend: 0, salesRevenue: 0, purchases: 0, roas: null, costPerResult: null, ticket: null, campaigns: [], dataState: 'empty' as const, dataError: null }
      return {
        ...client,
        dataState: m.state,
        dataError: m.error ?? null,
        spendMonth: Math.round(m.spend * 100) / 100,
        salesSpend: m.spend,
        salesRevenue: Math.round(m.revenue * 100) / 100,
        purchases: m.purchases,
        roas: m.spend > 0 && m.revenue > 0 ? Math.round((m.revenue / m.spend) * 100) / 100 : null,
        costPerResult: m.purchases > 0 ? Math.round((m.spend / m.purchases) * 100) / 100 : null,
        ticket: m.purchases > 0 ? Math.round((m.revenue / m.purchases) * 100) / 100 : null,
        campaigns: [...(m.campaigns ?? [])].sort((a, b) => b.spend - a.spend),
      }
    })
  }, [baseClients, rangeData, rangeKey, useSynced])

  const bodyRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4200)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const body = bodyRef.current
    if (!body || body.scrollWidth === 0) return
    setThumb(Math.min(1, Math.max(0.12, body.clientWidth / body.scrollWidth)))
  }, [])

  const visibleColumns = order.filter((id) => !hidden.includes(id))
  const tableWidth = visibleColumns.reduce((total, id) => total + (COLUMNS.find((column) => column.id === id)?.width ?? 0), 0)

  const editors = useMemo(() => Array.from(new Set(clients.map((client) => client.editor).filter(Boolean))), [clients])

  const counts = useMemo(() => {
    const base: Record<Situation, number> = { ativo: 0, onboarding: 0, stand_by: 0, churn: 0 }
    for (const client of clients) base[client.situation] += 1
    return base
  }, [clients])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return clients.filter((client) => {
      if (term && !client.name.toLowerCase().includes(term) && !client.segment.toLowerCase().includes(term)) return false
      if (situation && client.situation !== situation) return false
      if (alertFilter === 'com' && !client.alert) return false
      if (alertFilter === 'sem' && client.alert) return false
      if (campaign && client.campaignState !== campaign) return false
      if (delivery && client.deliveryState !== delivery) return false
      if (editor && client.editor !== editor) return false
      if (weekPending && client.routine.length >= ROUTINES.length) return false
      return true
    })
  }, [clients, query, situation, alertFilter, campaign, delivery, editor, weekPending])

  const sorted = useMemo(() => {
    // Contas sem cliente (azul) sempre no fim, qualquer que seja a ordenação.
    const unlinked = (c: MockClient) => (c.id.startsWith('conta:') ? 1 : 0)
    const rank = (c: MockClient) => (c.health === 'risk' ? 0 : c.health === 'ok' ? 1 : 2)
    if (!sort) return [...filtered].sort((a, b) => unlinked(a) - unlinked(b) || rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt-BR'))
    const multiplier = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (unlinked(a) !== unlinked(b)) return unlinked(a) - unlinked(b)
      const valueA = a[sort.key]
      const valueB = b[sort.key]
      if (valueA === null || valueA === undefined) return 1
      if (valueB === null || valueB === undefined) return -1
      if (typeof valueA === 'number' && typeof valueB === 'number') return (valueA - valueB) * multiplier
      return String(valueA).localeCompare(String(valueB), 'pt-BR') * multiplier
    })
  }, [filtered, sort])

  // Ativo = cliente acompanhado com campanha rodando (conjunto de anúncios ativo na Meta).
  const activeClients = clients.filter((client) => (client.activeAdsets ?? 0) > 0).length
  const watchedSpend = clients.reduce((total, client) => total + client.spendMonth, 0)
  const salesSpend = clients.reduce((total, client) => total + (client.salesSpend ?? 0), 0)
  const salesRevenue = clients.reduce((total, client) => total + (client.salesRevenue ?? 0), 0)
  const avgRoas = salesSpend > 0 ? salesRevenue / salesSpend : null
  const totalPurchases = clients.reduce((total, client) => total + (client.purchases ?? 0), 0)
  const avgCpa = totalPurchases > 0 ? salesSpend / totalPurchases : null
  const avgTicket = totalPurchases > 0 ? salesRevenue / totalPurchases : null
  const dailySpendTotal = clients.reduce((total, client) => total + (client.dailySpend ?? 0), 0)
  const endingSoon = clients
    .filter((client) => client.termination && daysUntil(client.termination) >= -3 && daysUntil(client.termination) <= 14)
    .sort((a, b) => (a.termination ?? '').localeCompare(b.termination ?? ''))
  const endingUrgent = endingSoon.filter((client) => daysUntil(client.termination!) <= RISK_DAYS).length
  const pendingCount = clients.filter((client) => client.routine.length < ROUTINES.length).length

  const update = (clientId: string, patch: Partial<MockClient>) => {
    setClients((current) => current.map((client) => (client.id === clientId ? { ...client, ...patch } : client)))
  }

  const syncScroll = () => {
    const body = bodyRef.current
    const header = headerRef.current
    if (!body || !header) return
    header.scrollLeft = body.scrollLeft
    const max = body.scrollWidth - body.clientWidth
    setProgress(max > 0 ? Math.min(1, body.scrollLeft / max) : 0)
    if (body.scrollWidth > 0) setThumb(Math.min(1, Math.max(0.12, body.clientWidth / body.scrollWidth)))
  }

  const scrollBy = (amount: number) => {
    bodyRef.current?.scrollBy({ left: amount, behavior: 'smooth' })
  }

  const toggleSort = (key?: SortKey) => {
    if (!key) return
    setSort((current) =>
      current?.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' },
    )
  }

  const moveColumn = (target: ColumnId) => {
    if (!dragColumn || dragColumn === target) return
    setOrder((current) => {
      const next = [...current]
      const from = next.indexOf(dragColumn)
      const to = next.indexOf(target)
      next.splice(from, 1)
      next.splice(to, 0, dragColumn)
      return next
    })
    setDragColumn(null)
  }

  const exportCsv = () => {
    const headers = visibleColumns.map((id) => COLUMNS.find((column) => column.id === id)?.label ?? id)
    const rows = sorted.map((client) => visibleColumns.map((id) => csvValue(client, id)))
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`
    const content = `\uFEFF${headers.map(escape).join(';')}\n${rows.map((row) => row.map(escape).join(';')).join('\n')}`
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'clientes-demo.csv'
    link.click()
    URL.revokeObjectURL(url)
    setToast('CSV gerado com os dados da tabela.')
  }

  const copy = async (value: string, message = 'Copiado.') => {
    try {
      await navigator.clipboard.writeText(value)
      setToast(message)
    } catch {
      setToast('Não foi possível copiar neste navegador.')
    }
  }

  const clearFilters = () => {
    setQuery('')
    setSituation('')
    setAlertFilter('')
    setCampaign('')
    setDelivery('')
    setEditor('')
    setWeekPending(false)
    setPeriod('')
    setPopover(null)
  }

  return (
    <div className="mx-auto w-full max-w-[1720px] px-4 pb-10 pt-5 sm:px-6 md:px-[30px] md:pt-[26px]">
      <h1 className="sr-only">Visão geral — {workspaceName}</h1>

      {endingSoon.length > 0 && <EndingSoon clients={endingSoon} urgent={endingUrgent} onOpen={openClient} />}

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <KpiCard
          label="Clientes ativos"
          value={String(activeClients)}
          sub={`com campanha rodando · ${clients.length} ${pl(clients.length, 'acompanhado')}`}
          icon={<Users size={18} strokeWidth={1.8} />}
        />
        <KpiCard
          label={`Gasto (${range.label})`}
          value={formatBRL(watchedSpend)}
          sub="Soma das contas acompanhadas"
          icon={<span className="text-[18px] font-bold">$</span>}
        />
        <KpiCard
          label="Valor de conversão"
          value={formatBRL(salesRevenue)}
          sub={`Receita das compras do pixel · ${formatBRL(salesSpend)} investidos em vendas`}
          icon={<span className="text-[15px] font-bold">R$</span>}
        />
        <KpiCard
          label="ROAS médio"
          value={avgRoas == null ? '—' : `${avgRoas.toFixed(2).replace('.', ',')}x`}
          sub="Só campanhas de vendas com pixel (retorno ÷ gasto)"
          icon={<span className="text-[15px] font-bold">x</span>}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 overflow-hidden rounded-[14px] border border-[#222225] bg-[#111113] xl:grid-cols-4">
        <MiniKpi label="Compras (pixel)" value={totalPurchases.toLocaleString('pt-BR')} sub="no mês, campanhas de vendas" />
        <MiniKpi label="Custo por compra" value={avgCpa == null ? '—' : formatBRL(avgCpa)} sub="gasto em vendas ÷ compras" />
        <MiniKpi label="Ticket médio" value={avgTicket == null ? '—' : formatBRL(avgTicket)} sub="valor de conversão ÷ compras" />
        <MiniKpi label="Gasto médio por dia" value={formatBRL(dailySpendTotal)} sub="últimos 7 dias completos" />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
        {(['risk', 'ok', 'unlinked', 'none'] as const).map((h) => {
          const count = clients.filter((c) => (c.health ?? 'ok') === h).length
          if (!count && h !== 'risk' && h !== 'ok') return null
          return (
            <span key={h} className="inline-flex items-center gap-1.5 rounded-full border border-[#222225] bg-[#111113] px-3 py-1 text-[#CFCBC4]" title={h === 'risk' ? 'Saldo baixo ou término próximo' : undefined}>
              <span className="h-2 w-2 rounded-full" style={{ background: HEALTH_COLOR[h], boxShadow: `0 0 8px ${HEALTH_COLOR[h]}` }} />
              <b className="tabular-nums text-[#F7F5F1]">{count}</b> {h === 'risk' ? 'precisam de atenção' : h === 'ok' ? 'tranquilos' : h === 'unlinked' ? 'contas sem cliente' : 'sem conta'}
            </span>
          )
        })}
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#222225] bg-[#111113] px-3 py-1 text-[#8E8A86]">
          <Clock size={12} className={refreshing ? 'animate-pulse text-[#D7141F]' : ''} />
          {refreshing
            ? 'Atualizando contas acompanhadas…'
            : `Atualiza sozinho a cada 5 min${refreshedAt ? ` · última ${refreshedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`}
        </span>
        {autoSync === 'running' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D7141F]/40 bg-[#D7141F]/10 px-3 py-1 text-[#FFB3B8]">
            <Clock size={12} className="animate-pulse" /> Puxando contas da Meta…
          </span>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-4 xl:mt-6 xl:flex-row xl:items-start xl:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-[48px] items-center rounded-[6px] border border-[#2A2A2E] bg-[#111113] px-1.5">
              <button
                type="button"
                onClick={() => { setPeriod(''); setMonth((current) => monthShift(current, -1)) }}
                aria-label="Mês anterior"
                className="rounded-[5px] p-2 text-[#86827D] transition-colors hover:bg-white/[0.04] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
              >
                <ChevronLeft size={17} />
              </button>
              <span className="mx-2 flex items-center gap-2 text-[14px] font-semibold text-[#ECE9E3]">
                <CalendarDays size={16} className="text-[#D7141F]" />
                {monthTitle(month)}
              </span>
              <button
                type="button"
                onClick={() => { setPeriod(''); setMonth((current) => monthShift(current, 1)) }}
                aria-label="Próximo mês"
                className="rounded-[5px] p-2 text-[#86827D] transition-colors hover:bg-white/[0.04] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2">
            {PERIODS.map((item) => {
              const active = period === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setPeriod(active ? '' : item.key)
                  }}
                  className={cn(
                    'flex h-[30px] items-center gap-1.5 rounded-[5px] border px-3 text-[12px] font-medium transition-colors',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]',
                    active
                      ? 'border-[#D7141F] bg-[#D7141F]/10 text-[#F0333D]'
                      : 'border-[#2A2A2E] bg-[#111113] text-[#CFCBC4] hover:border-[#D7141F]/50 hover:text-white',
                  )}
                >
                  {item.key === 'last30' && <Clock size={13} />}
                  {item.key === 'custom' && <SlidersHorizontal size={13} />}
                  {item.label}
                </button>
              )
            })}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#CFCBC4]">
            {period === 'custom' && (
              <>
                <input type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} className="mb-0 h-[30px] rounded-[5px] border border-[#2A2A2E] bg-[#111113] px-2 text-[12px]" aria-label="De" />
                <span>até</span>
                <input type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} className="mb-0 h-[30px] rounded-[5px] border border-[#2A2A2E] bg-[#111113] px-2 text-[12px]" aria-label="Até" />
              </>
            )}
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#85817C]">
              Métricas: {range.since.split('-').reverse().join('/')} a {range.until.split('-').reverse().join('/')}
              {rangeLoading ? ' · atualizando…' : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setNewClientOpen(true)}
            className="mt-2 flex h-[40px] items-center gap-2 rounded-[5px] bg-[#D7141F] px-4 text-[13px] font-bold text-[#FFFFFF] transition-colors hover:bg-[#F0333D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F0333D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#080809]"
          >
            <Plus size={17} strokeWidth={2.4} />
            Novo cliente
          </button>
        </div>

        <div className="flex flex-col items-start gap-2 xl:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 hidden text-[11px] font-bold font-mono uppercase tracking-[0.12em] text-[#8E8A86] sm:inline">Situação:</span>
            {(Object.keys(SITUATION_LABEL) as Situation[]).map((key) => {
              const active = situation === key
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSituation(active ? '' : key)}
                  className={cn(
                    'flex h-[36px] items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition-colors',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]',
                    SITUATION_CHIP[key],
                    active ? 'ring-1 ring-inset ring-current' : 'opacity-90 hover:opacity-100',
                  )}
                >
                  {SITUATION_LABEL[key]}
                  <span className="text-[11px] font-bold text-[#CFCBC4]/70">{counts[key]}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            aria-pressed={weekPending}
            onClick={() => setWeekPending((value) => !value)}
            className={cn(
              'flex h-[38px] items-center gap-3 rounded-full border px-4 text-[13px] transition-colors',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]',
              weekPending
                ? 'border-[#D7141F] bg-[#D7141F]/10 text-[#F0333D]'
                : 'border-[#2A2A2E] bg-[#111113] text-[#CFCBC4] hover:border-[#D7141F]/50',
            )}
          >
            Só pendências da semana
            <span className="text-[11px] font-bold text-[#8E8A86]">{pendingCount}</span>
          </button>
        </div>
      </div>

      <div className={cn('relative mt-5 flex flex-wrap items-center gap-2.5 xl:mt-6', popover === 'filters' && 'z-40')}>
        <div className="relative min-w-[196px] flex-1 xl:max-w-[280px]">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#86827D]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar por cliente ou segmento"
            aria-label="Buscar por cliente ou segmento"
            className="mb-0 h-[42px] w-full rounded-[6px] border border-[#2A2A2E] bg-[#111113] pl-9 pr-3 text-[13px] text-[#ECE9E3] outline-none transition-colors placeholder:text-[#85817C] focus:border-[#D7141F] focus:ring-2 focus:ring-[#D7141F]/20"
          />
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setPopover((current) => (current === 'filters' ? null : 'filters'))}
            className="flex h-[42px] items-center gap-2 rounded-[6px] border border-[#2A2A2E] bg-[#111113] px-4 text-[13px] font-medium text-[#CFCBC4] transition-colors hover:border-[#D7141F]/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
          >
            <SlidersHorizontal size={15} />
            Filtros
          </button>
          {popover === 'filters' && (
            <>
              <button type="button" aria-label="Fechar filtros" onClick={() => setPopover(null)} className="fixed inset-0 z-30 cursor-default" />
              <div className="absolute left-0 top-[52px] z-40 w-[300px] rounded-[6px] border border-[#2A2A2E] bg-[#0E0E10] p-2 shadow-2xl">
                <p className="px-2 pb-1 pt-1 text-[10px] font-bold font-mono uppercase tracking-[0.14em] text-[#85817C]">Filtros rápidos</p>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[5px] px-2 py-2 text-[13px] text-[#CFCBC4] hover:bg-white/[0.04]">
                  <span className="flex items-center gap-2"><AlertTriangle size={14} className="text-[#FBBF24]" /> Somente com alerta</span>
                  <Toggle size="sm" label="Somente com alerta" checked={alertFilter === 'com'} onChange={(value) => setAlertFilter(value ? 'com' : '')} />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[5px] px-2 py-2 text-[13px] text-[#CFCBC4] hover:bg-white/[0.04]">
                  <span className="flex items-center gap-2"><FileText size={14} className="text-[#D7141F]" /> Rotina pendente</span>
                  <Toggle size="sm" label="Rotina pendente" checked={weekPending} onChange={setWeekPending} />
                </label>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-1 w-full rounded-[5px] border border-[#2A2A2E] px-3 py-2 text-[12px] font-semibold text-[#CFCBC4] hover:border-[#D7141F]/50 hover:text-white"
                >
                  Limpar filtros
                </button>
              </div>
            </>
          )}
        </div>

        <FilterSelect
          value={alertFilter}
          onChange={setAlertFilter}
          label="Todos alertas"
          options={[
            { value: '', label: 'Todos alertas' },
            { value: 'com', label: 'Com alerta' },
            { value: 'sem', label: 'Sem alerta' },
          ]}
        />
        <FilterSelect value={campaign} onChange={setCampaign} label="Todos estados" options={Object.entries(CAMPAIGN_LABEL).map(([value, label]) => ({ value, label }))} />
        <FilterSelect value={delivery} onChange={setDelivery} label="Todas entregas" options={Object.entries(DELIVERY_LABEL).map(([value, label]) => ({ value, label }))} />
        <FilterSelect
          value={editor}
          onChange={setEditor}
          label="Todos editores"
          options={[{ value: '', label: 'Todos editores' }, ...editors.map((name) => ({ value: name, label: name }))]}
        />

        <div className="ml-auto flex items-center gap-2.5">
          <div className="relative">
            <button
              type="button"
              onClick={() => setPopover((current) => (current === 'columns' ? null : 'columns'))}
              className="flex h-[42px] items-center gap-2 rounded-[6px] border border-[#2A2A2E] bg-[#111113] px-4 text-[13px] font-medium text-[#CFCBC4] transition-colors hover:border-[#D7141F]/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
            >
              <ListFilter size={15} />
              Colunas
            </button>
            {popover === 'columns' && (
              <>
                <button type="button" aria-label="Fechar colunas" onClick={() => setPopover(null)} className="fixed inset-0 z-30 cursor-default" />
                <div className="absolute right-0 top-[52px] z-40 w-[250px] rounded-[6px] border border-[#2A2A2E] bg-[#0E0E10] p-2 shadow-2xl">
                  <p className="px-2 pb-1 pt-1 text-[10px] font-bold font-mono uppercase tracking-[0.14em] text-[#85817C]">Modelo salvo</p>
                  <div className="flex flex-wrap gap-1.5 px-2 pb-2">
                    {COLUMN_PRESETS.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => {
                          setPreset(p.key)
                          setHidden(hiddenFor(p.key))
                        }}
                        className={cn(
                          'h-[26px] rounded-[5px] border px-2.5 text-[11px] font-medium',
                          preset === p.key ? 'border-[#D7141F] bg-[#D7141F]/10 text-[#F0333D]' : 'border-[#2A2A2E] text-[#CFCBC4] hover:border-[#D7141F]/50',
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <p className="px-2 pb-1 pt-1 text-[10px] font-bold font-mono uppercase tracking-[0.14em] text-[#85817C]">Colunas visíveis</p>
                  {COLUMNS.map((column) => {
                    const checked = !hidden.includes(column.id)
                    return (
                      <label key={column.id} className="flex cursor-pointer items-center justify-between gap-3 rounded-[5px] px-2 py-1.5 text-[12px] text-[#CFCBC4] hover:bg-white/[0.04]">
                        {column.id === 'spend' ? `Gasto (${range.label})` : column.label}
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setPreset('personalizado')
                            setHidden((current) => (checked ? [...current, column.id] : current.filter((id) => id !== column.id)))
                          }}
                          className="mb-0 h-3.5 w-3.5 accent-[#D7141F]"
                        />
                      </label>
                    )
                  })}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={exportCsv}
            className="flex h-[42px] items-center gap-2 rounded-[6px] border border-[#2A2A2E] bg-[#111113] px-4 text-[13px] font-medium text-[#CFCBC4] transition-colors hover:border-[#D7141F]/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
          >
            <Download size={15} />
            <span className="hidden sm:inline">Exportar CSV</span>
          </button>
        </div>
      </div>

      <div className="mt-4 flex h-[46px] items-center gap-3 rounded-[6px] border border-[#1C1C1F] bg-[#111113] px-3.5 xl:mt-5">
        <ArrowLeftRight size={17} className="shrink-0 text-[#D7141F]" />
        <span className="hidden whitespace-nowrap text-[11px] font-bold font-mono uppercase tracking-[0.14em] text-[#8E8A86] sm:inline">
          Navegação horizontal:
        </span>
        <button
          type="button"
          onClick={() => scrollBy(-520)}
          className="flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 text-[13px] text-[#CFCBC4] hover:bg-white/[0.05] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
        >
          <ChevronLeft size={16} />
          Esquerda
        </button>
        <div className="relative h-[10px] min-w-[60px] flex-1 overflow-hidden rounded-full bg-[#1D1D20]">
          <div
            className="absolute inset-y-0 rounded-full bg-[#D7141F]/70 transition-[left,width] duration-150"
            style={{ width: `${thumb * 100}%`, left: `${progress * (100 - thumb * 100)}%` }}
          />
        </div>
        <button
          type="button"
          onClick={() => scrollBy(520)}
          className="flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 text-[13px] text-[#CFCBC4] hover:bg-white/[0.05] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
        >
          Direita
          <ChevronRight size={16} />
        </button>
      </div>

      <div className="mt-4 rounded-[6px] border border-[#1C1C1F]">
        <div className="sticky top-0 z-30 overflow-hidden rounded-t-xl border-b border-[#1C1C1F] bg-[#111113]">
          <div ref={headerRef} className="overflow-hidden">
            <table className="w-full table-fixed border-0 bg-transparent" style={{ width: tableWidth }} aria-label="Cabeçalhos da lista de clientes">
              <colgroup>
                {visibleColumns.map((id) => (
                  <col key={id} style={{ width: COLUMNS.find((column) => column.id === id)?.width }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {visibleColumns.map((id) => {
                    const column = COLUMNS.find((item) => item.id === id)!
                    const sticky = id === 'client'
                    const activeSort = sort?.key === column.sortKey
                    return (
                      <th
                        key={id}
                        scope="col"
                        draggable
                        onDragStart={() => setDragColumn(id)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={() => moveColumn(id)}
                        className={cn(
                          'group h-[52px] border-b border-[#1C1C1F] bg-[#111113] px-3 py-0 text-left align-middle',
                          sticky && 'sticky left-0 z-10 border-r border-r-[#18181B]',
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <GripVertical size={12} className="shrink-0 cursor-grab text-[#3D3D43] opacity-0 transition-opacity group-hover:opacity-100" />
                          <button
                            type="button"
                            onClick={() => toggleSort(column.sortKey)}
                            className="flex min-w-0 flex-1 items-center gap-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
                          >
                            <span className="text-[10px] font-bold uppercase leading-[1.25] tracking-[0.06em] text-[#8E8A86]">
                              {column.id === 'spend' ? `Gasto (${range.label})` : column.label}
                            </span>
                            {column.sortKey && (
                              <span className="shrink-0 text-[#85817C]">
                                {!activeSort ? (
                                  <ChevronsUpDown size={12} />
                                ) : sort?.dir === 'asc' ? (
                                  <ArrowUp size={12} className="text-[#D7141F]" />
                                ) : (
                                  <ArrowDown size={12} className="text-[#D7141F]" />
                                )}
                              </span>
                            )}
                          </button>
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
            </table>
          </div>
        </div>

        <div ref={bodyRef} onScroll={syncScroll} className="hub-scrollbar overflow-x-auto rounded-b-xl bg-[#111113]">
          <table className="w-full table-fixed border-0 bg-transparent" style={{ width: tableWidth }} aria-label="Lista de clientes">
            <colgroup>
              {visibleColumns.map((id) => (
                <col key={id} style={{ width: COLUMNS.find((column) => column.id === id)?.width }} />
              ))}
            </colgroup>
            <tbody>
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={visibleColumns.length} className="h-[120px] px-6 text-center text-[13px] text-[#8E8A86]">
                    Nenhum cliente corresponde aos filtros.
                  </td>
                </tr>
              )}
              {sorted.map((client) => {
                const changeDays = daysSince(client.lastChange)
                return (
                  <tr
                    key={client.id}
                    className={cn(
                      'group border-b border-[#1C1C1F] last:border-b-0 hover:bg-[#151517]',
                      client.health === 'unlinked' && 'shadow-[inset_3px_0_0_#3B82F6]',
                      client.health === 'risk' && 'shadow-[inset_3px_0_0_#FF3B47]',
                    )}
                  >
                    {visibleColumns.map((id) => (
                      <td
                        key={id}
                        className={cn(
                          'h-[78px] px-3 py-0 align-middle text-[13px] text-[#DCD8D1]',
                          id === 'client' && 'sticky left-0 z-10 border-r border-r-[#18181B] bg-[#111113] group-hover:bg-[#151517]',
                        )}
                      >
                        {id === 'client' && <ClientCell client={client} onOpen={() => openClient(client)} />}
                        {id === 'situation' && (
                          <PillSelect
                            value={client.situation}
                            onChange={(value) => saveSituation(client, value as Situation)}
                            options={Object.entries(SITUATION_LABEL).map(([value, label]) => ({ value, label }))}
                            className={SITUATION_PILL[client.situation]}
                          />
                        )}
                        {id === 'tags' && (
                          <TagsCell
                            tags={client.tags}
                            onRemove={(tagId) => update(client.id, { tags: client.tags.filter((tag) => tag.id !== tagId) })}
                            onAdd={() => setTagFor(client)}
                          />
                        )}
                        {id === 'spend' && (
                          <div className="min-w-0">
                            {client.dataState === 'error' ? (
                              <p className="truncate text-[12px] font-semibold text-[#FF8A90]" title={client.dataError ?? undefined}>
                                Erro ao ler a Meta
                              </p>
                            ) : client.dataState === 'empty' && client.spendMonth === 0 ? (
                              <p className="truncate text-[12px] font-semibold text-[#86827D]" title="A Meta não tem entrega nesse período">
                                {client.accountsCount ? 'Sem dados no período' : '—'}
                              </p>
                            ) : (
                              <p className="truncate text-[14px] font-semibold tabular-nums text-[#F7F5F1]">{formatBRL(client.spendMonth)}</p>
                            )}
                            {client.dataState === 'error' && client.spendMonth > 0 && (
                              <p className="mt-0.5 truncate text-[10px] text-[#86827D]">Última leitura: {formatBRL(client.spendMonth)}</p>
                            )}
                            {client.balance !== null && client.dataState !== 'error' && (
                              <p className="mt-0.5 truncate text-[10px] text-[#86827D]">Ontem: {formatBRL(client.spendYesterday)}</p>
                            )}
                          </div>
                        )}
                        {id === 'balance' && <BalanceCell client={client} onEditFunding={ws && canSync && client.fundingAccounts?.length ? () => setFundingFor(client) : undefined} />}
                        {id === 'roas' && (
                          <span
                            title="Só campanhas de vendas: compras do pixel ÷ gasto em vendas no mês"
                            className={cn(
                              'font-mono text-[13px] font-bold tabular-nums',
                              client.roas == null ? 'text-[#6E6A66]' : client.roas >= 3 ? 'text-[#34D399]' : client.roas >= 1 ? 'text-[#FBBF24]' : 'text-[#FF6A3D]',
                            )}
                          >
                            {client.roas == null ? '—' : `${client.roas.toFixed(2).replace('.', ',')}x`}
                          </span>
                        )}
                        {id === 'revenue' && (
                          <span title="Receita das compras do pixel no mês (campanhas de vendas)" className="font-mono text-[13px] font-bold tabular-nums text-[#F7F5F1]">
                            {(client.salesRevenue ?? 0) > 0 ? formatBRL(client.salesRevenue ?? 0) : '—'}
                          </span>
                        )}
                        {id === 'purchases' && (
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-bold tabular-nums text-[#F7F5F1]">{(client.purchases ?? 0) > 0 ? client.purchases : '—'}</p>
                            <p className="mt-0.5 truncate text-[10px] text-[#86827D]">
                              {(client.purchases ?? 0) > 0 ? 'compras no pixel' : runsSales(client) ? 'sem compras de vendas' : 'não roda vendas'}
                            </p>
                          </div>
                        )}
                        {id === 'ticket' && (
                          <div className="min-w-0" title="Valor de conversão ÷ compras do pixel (campanhas de vendas)">
                            <p className="truncate font-mono text-[13px] font-bold tabular-nums text-[#F7F5F1]">{client.ticket == null ? '—' : formatBRL(client.ticket)}</p>
                            <p className="mt-0.5 truncate text-[10px] text-[#86827D]">{client.ticket != null ? 'por compra' : runsSales(client) ? 'sem compras de vendas' : 'não roda vendas'}</p>
                          </div>
                        )}
                        {id === 'results' && <ResultsCell client={client} onOpen={() => setResultsFor(client)} />}
                        {id === 'cpr' && <CostCell client={client} />}
                        {id === 'termination' && <TerminationCell client={client} />}
                        {id === 'lastChange' && (
                          <div>
                            {changeDays > 14 ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-2 py-1 text-[10px] font-semibold text-[#FBBF24]">
                                <AlertTriangle size={11} /> {relativeLabel(client.lastChange)}
                              </span>
                            ) : changeDays <= 1 ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[#D7141F]/45 bg-[#D7141F]/10 px-2 py-1 text-[10px] font-semibold text-[#F0333D]">
                                <Sparkles size={11} /> {relativeLabel(client.lastChange)}
                              </span>
                            ) : (
                              <span className="text-[12px] text-[#8E8A86]">{relativeLabel(client.lastChange)}</span>
                            )}
                          </div>
                        )}
                        {id === 'pix' && (
                          <div>
                            {client.pixPaidAt ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#34D399]">
                                <Check size={12} /> {relativeLabel(client.pixPaidAt)}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setPixFor(client)}
                                className="text-[11px] font-medium text-[#8E8A86] transition-colors hover:text-[#ECE9E3]"
                              >
                                + Registrar Pix
                              </button>
                            )}
                          </div>
                        )}
                        {id === 'campaign' && <CampaignCell client={client} />}
                        {id === 'routine' && (
                          <div className="flex items-center gap-1.5">
                            {ROUTINES.map((item) => {
                              const done = client.routine.includes(item.key)
                              const noteAlert = item.key === 'note' && client.notePending
                              return (
                                <button
                                  key={item.key}
                                  type="button"
                                  title={`${item.label}${done ? ' — feito' : ' — pendente'}`}
                                  aria-label={`${item.label} de ${client.name}`}
                                  aria-pressed={done}
                                  onClick={() =>
                                    update(client.id, {
                                      routine: done ? client.routine.filter((key) => key !== item.key) : [...client.routine, item.key],
                                      notePending: item.key === 'note' ? false : client.notePending,
                                    })
                                  }
                                  className={cn(
                                    'relative flex h-[34px] w-[34px] items-center justify-center rounded-[5px] border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]',
                                    done
                                      ? 'border-[#D7141F] bg-[#D7141F] text-[#FFFFFF]'
                                      : noteAlert
                                        ? 'border-[#FF6A3D]/75 bg-[#FF6A3D]/10 text-[#FF6A3D]'
                                        : 'border-[#2A2A2E] bg-[#0D0D0E] text-[#8E8A86] hover:border-[#D7141F]/60 hover:text-[#ECE9E3]',
                                  )}
                                >
                                  <item.Icon size={15} strokeWidth={1.8} />
                                  {noteAlert && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#FF6A3D]" />}
                                </button>
                              )
                            })}
                          </div>
                        )}
                        {id === 'creative' && (
                          <MiniSelect
                            value={client.creativeStatus}
                            onChange={(value) => update(client.id, { creativeStatus: value as MockClient['creativeStatus'] })}
                            options={Object.entries(CREATIVE_LABEL).map(([value, label]) => ({ value, label }))}
                            accent={client.creativeStatus !== 'nao_definido'}
                            muted={client.creativeStatus === 'nao_definido'}
                          />
                        )}
                        {id === 'delivery' && (
                          <div className="flex items-center gap-1">
                            <MiniSelect
                              value={client.deliveryState}
                              onChange={(value) => update(client.id, { deliveryState: value as MockClient['deliveryState'] })}
                              options={Object.entries(DELIVERY_LABEL).map(([value, label]) => ({ value, label }))}
                              className="w-[118px]"
                              muted={client.deliveryState === 'pendente'}
                            />
                            <EditorSelect
                              value={client.editor}
                              editors={editors}
                              onChange={(value) => update(client.id, { editor: value })}
                            />
                            <button
                              type="button"
                              onClick={() => setLinksFor(client)}
                              className="flex items-center gap-1 text-[11px] text-[#8E8A86] transition-colors hover:text-[#ECE9E3]"
                            >
                              <Link2 size={12} />
                              Links
                            </button>
                            <button
                              type="button"
                              onClick={() => copy(client.name, `Nome de ${client.name} copiado.`)}
                              aria-label={`Copiar nome de ${client.name}`}
                              className="rounded-md p-1 text-[#86827D] transition-colors hover:bg-white/[0.05] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]"
                            >
                              <Copy size={13} />
                            </button>
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#85817C]">
        <span>
          {sorted.length} de {clients.length} clientes · contas de anúncio sincronizadas da Meta (botão Sincronizar)
        </span>
        <span className="flex items-center gap-1.5">
          <Info size={12} /> Role horizontalmente para ver todas as colunas
        </span>
      </div>

      {newClientOpen && (
        <NewClientModal
          onClose={() => setNewClientOpen(false)}
          onCreate={(client) => {
            setClients((current) => [client, ...current])
            setNewClientOpen(false)
            setToast('Cliente adicionado apenas nesta demonstração (sem persistência).')
          }}
        />
      )}

      {pixFor && (
        <PixModal
          client={pixFor}
          onClose={() => setPixFor(null)}
          onSave={(amount) => {
            update(pixFor.id, { pixPaidAt: new Date().toISOString(), pixAmount: amount })
            setPixFor(null)
            setToast(`Pix de ${formatBRL(amount)} registrado nesta demonstração.`)
          }}
        />
      )}

      {tagFor && (
        <TagsModal
          client={tagFor}
          allTags={tags}
          onClose={() => setTagFor(null)}
          onToggle={(tag) => {
            const has = tagFor.tags.some((item) => item.id === tag.id)
            update(tagFor.id, { tags: has ? tagFor.tags.filter((item) => item.id !== tag.id) : [...tagFor.tags, tag] })
            setTagFor({ ...tagFor, tags: has ? tagFor.tags.filter((item) => item.id !== tag.id) : [...tagFor.tags, tag] })
          }}
          onCreate={(name) => {
            const color = '#D7141F'
            const newTag: MockTag = { id: `tag-local-${Date.now()}`, name, color }
            setTags((current) => [...current, newTag])
            update(tagFor.id, { tags: [...tagFor.tags, newTag] })
            setTagFor({ ...tagFor, tags: [...tagFor.tags, newTag] })
          }}
        />
      )}

      {resultsFor && <CampaignResultsModal client={resultsFor} onClose={() => setResultsFor(null)} />}

      {fundingFor && ws && (
        <FundingModal
          client={fundingFor}
          onClose={() => setFundingFor(null)}
          onSave={async (accountId, value) => {
            const res = await setFundingOverrideAction(ws, accountId, value)
            if (!res.ok) return setToast(res.error)
            const accounts = (fundingFor.fundingAccounts ?? []).map((a) => (a.id === accountId ? { ...a, override: value } : a))
            setFundingFor({ ...fundingFor, fundingAccounts: accounts })
            update(fundingFor.id, { fundingAccounts: accounts })
            setToast(value ? `Forma de pagamento corrigida para ${value === 'pix' ? 'Pix' : 'cartão'}.` : 'Voltou a seguir o que a Meta informa.')
            router.refresh()
          }}
        />
      )}

      {linksFor && (
        <LinksModal
          client={linksFor}
          onClose={() => setLinksFor(null)}
          onCopy={(label) => copy(`https://undercut.example/demo/${linksFor.id}/${label.toLowerCase()}`, 'Link fictício copiado.')}
        />
      )}

      <Toast message={toast} />
    </div>
  )
}

function csvValue(client: MockClient, id: ColumnId): string {
  switch (id) {
    case 'client':
      return client.name
    case 'situation':
      return SITUATION_LABEL[client.situation]
    case 'tags':
      return client.tags.map((tag) => tag.name).join(' | ')
    case 'spend':
      return client.spendMonth.toFixed(2).replace('.', ',')
    case 'balance':
      if (client.balance === null) return 'Sem conta'
      if (client.balance < 0) return `Devedor ${(-client.balance).toFixed(2).replace('.', ',')}`
      if (client.funding === 'card') return `Cartão (a cobrar ${(client.unbilled ?? 0).toFixed(2).replace('.', ',')})`
      return `${client.balance.toFixed(2).replace('.', ',')}${client.daysLeft != null ? ` (${Math.floor(client.daysLeft)}d)` : ''}`
    case 'roas':
      return client.roas == null ? '' : client.roas.toFixed(2).replace('.', ',')
    case 'revenue':
      return (client.salesRevenue ?? 0).toFixed(2).replace('.', ',')
    case 'purchases':
      return String(client.purchases ?? 0)
    case 'ticket':
      return client.ticket == null ? '' : client.ticket.toFixed(2).replace('.', ',')
    case 'results':
      return totalsByKind(client.campaigns ?? [])
        .map((t) => {
          const cost = kindCost(t)
          return `${KIND_LABEL[t.kind].title}: ${t.result} ${KIND_LABEL[t.kind].result.toLowerCase()}${cost == null ? '' : ` (${cost.toFixed(2).replace('.', ',')})`}`
        })
        .join(' | ')
    case 'cpr':
      return client.costPerResult == null ? '' : client.costPerResult.toFixed(2).replace('.', ',')
    case 'termination':
      return client.termination ?? ''
    case 'lastChange':
      return relativeLabel(client.lastChange)
    case 'pix':
      return client.pixPaidAt ? relativeLabel(client.pixPaidAt) : 'Pendente'
    case 'campaign':
      return (client.activeAdsets ?? 0) > 0 ? (client.health === 'risk' ? `Ativa · ${client.healthReason ?? 'atenção'}` : 'Ativa · tudo certo') : CAMPAIGN_LABEL[client.campaignState]
    case 'routine':
      return `${client.routine.length}/6`
    case 'creative':
      return CREATIVE_LABEL[client.creativeStatus]
    case 'delivery':
      return `${DELIVERY_LABEL[client.deliveryState]} / ${client.editor || 'Sem editor'}`
    default:
      return ''
  }
}

/** Saldo conforme o abastecimento: Pix (saldo disponível + quantos dias dura) · cartão (a cobrar) · devedor. */
function BalanceCell({ client, onEditFunding }: { client: MockClient; onEditFunding?: () => void }) {
  if (client.balance === null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-[#8E8A86]">Sem conta</span>
        <button
          type="button"
          onClick={() => window.location.assign(window.location.pathname.replace(/\/visao-geral.*$/, '/contas'))}
          className="rounded-md border border-[#D7141F]/45 bg-[#D7141F]/5 px-2 py-0.5 text-[10px] font-semibold text-[#F0333D] hover:bg-[#D7141F]/15"
        >
          Vincular conta
        </button>
      </div>
    )
  }
  const daily = client.dailySpend ?? 0
  const dailyLabel = daily > 0 ? `${formatBRL(daily)}/dia` : 'sem gasto nos últimos 7 dias'
  const kind = client.funding ?? 'unknown'
  const corrected = (client.fundingAccounts ?? []).some((a) => a.override)
  const badge = (label: string, tone: 'pix' | 'card' | 'debt') => {
    const cls = cn(
      'shrink-0 rounded px-1.5 py-[1px] font-mono text-[9px] font-bold uppercase tracking-[0.08em]',
      tone === 'pix' ? 'bg-[#34D399]/12 text-[#34D399]' : tone === 'card' ? 'bg-[#60A5FA]/12 text-[#93C5FD]' : 'bg-[#FF6A3D]/15 text-[#FF6A3D]',
    )
    if (!onEditFunding || tone === 'debt') return <span className={cls}>{label}</span>
    return (
      <button
        type="button"
        onClick={onEditFunding}
        title={corrected ? 'Forma de pagamento corrigida à mão. Clique para mudar' : 'Puxou errado? Clique para corrigir Pix/cartão'}
        className={cn(cls, 'inline-flex items-center gap-1 hover:brightness-125')}
      >
        {label}
        {corrected ? '*' : ''}
        <ChevronDown size={9} />
      </button>
    )
  }

  if (client.balance < 0) {
    return (
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {badge('Devedor', 'debt')}
          <p className="truncate text-[14px] font-bold tabular-nums text-[#FF6A3D]">{formatBRL(-client.balance)}</p>
        </div>
        <p className="mt-1 truncate text-[10px] text-[#FF9C7A]">Pagamento pendente na Meta · {dailyLabel}</p>
      </div>
    )
  }

  if (kind === 'card') {
    return (
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {badge('Cartão', 'card')}
          <p className="truncate text-[13px] font-semibold tabular-nums text-[#F7F5F1]">a cobrar {formatBRL(client.unbilled ?? 0)}</p>
        </div>
        <p className="mt-1 truncate text-[10px] text-[#86827D]">{dailyLabel} · cobrança automática no cartão</p>
      </div>
    )
  }

  // Marcada como Pix mas pós-paga na Meta (pagamento manual por Pix): não há saldo, há valor a pagar.
  if (kind === 'pix' && client.balance === 0 && client.daysLeft === null && (client.pixDue ?? 0) > 0) {
    return (
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {badge('Pix', 'pix')}
          <p className="truncate text-[13px] font-semibold tabular-nums text-[#F7F5F1]">a pagar {formatBRL(client.pixDue ?? 0)}</p>
        </div>
        <p className="mt-1 truncate text-[10px] text-[#86827D]">{dailyLabel} · pagamento manual por Pix</p>
      </div>
    )
  }

  const low = client.daysLeft !== null && client.daysLeft <= RISK_DAYS
  const days = client.daysLeft === null ? null : Math.max(0, Math.floor(client.daysLeft))
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {badge(kind === 'mixed' ? 'Pix+cartão' : 'Pix', 'pix')}
          <p className={cn('truncate text-[14px] font-bold tabular-nums', low ? 'text-[#FF6A3D]' : 'text-[#F7F5F1]')}>{formatBRL(client.balance)}</p>
        </div>
        <span className={cn('shrink-0 text-[11px] font-semibold tabular-nums', low ? 'text-[#FF6A3D]' : 'text-[#8E8A86]')}>
          {days === null ? '—' : `dura ${days}d`}
        </span>
      </div>
      <div className="mt-1.5 h-[5px] w-full overflow-hidden rounded-full bg-[#1D1D20]">
        <span
          className={cn('block h-full rounded-full', low ? 'bg-[#FF6A3D]' : 'bg-[#34D399]')}
          style={{ width: `${Math.min(100, Math.max(4, (client.daysLeft ?? 0) * 7))}%` }}
        />
      </div>
      <p className="mt-1 truncate text-[10px] text-[#86827D]">
        {dailyLabel}
        {kind === 'mixed' ? ` · cartão a cobrar ${formatBRL(client.unbilled ?? 0)}` : ''}
      </p>
    </div>
  )
}

/** Situação real das campanhas: verde = rodando e tudo certo · vermelho = rodando com problema (saldo/término). */
function CampaignCell({ client }: { client: MockClient }) {
  const running = (client.activeAdsets ?? 0) > 0
  const risk = client.health === 'risk'
  if (!client.accountsCount) return <span className="text-[12px] text-[#6E6A66]">—</span>
  if (!running) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2A2A2E] bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-[#8E8A86]">
        <span className="h-2 w-2 rounded-full bg-[#6E6A66]" />
        {client.campaignState === 'pausado' ? 'Pausada' : 'Sem campanha ativa'}
      </span>
    )
  }
  return (
    <div className="min-w-0" title={client.healthReason}>
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold',
          risk ? 'border-[#FF3B47]/50 bg-[#FF3B47]/12 text-[#FF6B73]' : 'border-[#34D399]/40 bg-[#34D399]/12 text-[#34D399]',
        )}
      >
        <span className={cn('h-2 w-2 rounded-full', risk ? 'bg-[#FF3B47]' : 'bg-[#34D399]')} style={{ boxShadow: `0 0 8px ${risk ? '#FF3B47' : '#34D399'}` }} />
        Ativa
      </span>
      <p className={cn('mt-1 truncate text-[10px]', risk ? 'text-[#FF9C7A]' : 'text-[#86827D]')}>
        {risk ? client.healthReason : `Tudo certo · ${client.activeAdsets} ${pl(client.activeAdsets, 'conjunto')}`}
      </p>
    </div>
  )
}

/** Data de término mais próxima + quantos dias faltam (vermelho até 3 dias). */
function TerminationCell({ client }: { client: MockClient }) {
  if (!client.termination) {
    return <span className="text-[12px] text-[#8E8A86]">{client.runsContinuously ? 'Contínua' : '—'}</span>
  }
  const d = daysUntil(client.termination)
  return (
    <div>
      <p className="tabular-nums text-[13px] text-[#DCD8D1]">{shortDate(client.termination)}</p>
      <p className={cn('mt-0.5 text-[10px] font-semibold', d < 0 ? 'text-[#6E6A66]' : d <= RISK_DAYS ? 'text-[#FF6A3D]' : 'text-[#86827D]')}>
        {d < 0 ? 'encerrada' : d === 0 ? 'termina hoje' : `em ${d} ${pl(d, 'dia')}`}
      </p>
    </div>
  )
}


function MiniKpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <section className="border-b border-r border-[#1C1C1F] px-4 py-3.5 md:px-5 [&:nth-child(2n)]:border-r-0 xl:border-b-0 xl:[&:nth-child(2n)]:border-r xl:last:border-r-0" title={sub}>
      <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.13em] text-[#8E8A86]">{label}</p>
      <p className="mt-1 font-display text-[22px] leading-none tracking-[0.01em] text-[#F7F5F1] md:text-[26px]">{value}</p>
      <p className="mt-1 hidden truncate text-[11px] text-[#6E6A66] md:block">{sub}</p>
    </section>
  )
}

function KpiCard({ label, value, sub, icon }: { label: string; value: string; sub: string; icon: React.ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-[14px] border border-[#222225] bg-[linear-gradient(180deg,#141417_0%,#101012_100%)] p-4 md:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.13em] text-[#8E8A86] md:text-[11px]">{label}</p>
        <span className="hidden h-8 w-8 items-center justify-center rounded-full border border-[#222225] bg-[#0B0B0C] text-[#D7141F] sm:flex" aria-hidden="true">
          {icon}
        </span>
      </div>
      <p className="mt-2 font-display text-[28px] leading-none tracking-[0.01em] text-[#F7F5F1] md:text-[38px]">{value}</p>
      <p className="mt-1.5 line-clamp-2 text-[11px] text-[#86827D] md:text-[12px]">{sub}</p>
    </section>
  )
}

/** Painel fixo no topo: contas que terminam em até 14 dias (ou já passaram há até 3) — para não esquecer de alterar. */
function EndingSoon({ clients, urgent, onOpen }: { clients: MockClient[]; urgent: number; onOpen: (client: MockClient) => void }) {
  const [all, setAll] = useState(false)
  const list = all ? clients : clients.slice(0, 8)
  return (
    <section
      aria-label="Contas que encerram em breve"
      className={cn(
        'relative mb-4 overflow-hidden rounded-[16px] border p-3.5 md:p-4',
        urgent ? 'border-[#FF3B47]/55 bg-[linear-gradient(90deg,rgba(255,59,71,0.14)_0%,rgba(17,17,19,1)_55%)]' : 'border-[#FBBF24]/40 bg-[linear-gradient(90deg,rgba(251,191,36,0.10)_0%,rgba(17,17,19,1)_55%)]',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2.5 text-[14px] font-bold text-[#F7F5F1]">
          <span className={cn('uc-lamp', urgent ? 'uc-lamp-blink text-[#FF3B47]' : 'uc-lamp-soft text-[#FBBF24]')} />
          Encerram em breve
          <span className={cn('rounded-full px-2 py-0.5 font-mono text-[11px]', urgent ? 'bg-[#FF3B47] text-white' : 'bg-[#FBBF24] text-[#1A1407]')}>{clients.length}</span>
        </p>
        <p className="text-[12px] text-[#AFAAA3]">{urgent ? `${urgent} em até ${RISK_DAYS} dias — altere o término ou a verba antes que parem.` : 'Altere o término ou a verba antes que parem.'}</p>
      </div>
      <div className="-mx-3.5 mt-3 flex gap-2 overflow-x-auto px-3.5 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 lg:grid-cols-4">
        {list.map((client) => {
          const d = daysUntil(client.termination!)
          const tone = d < 0 ? '#8E8A86' : d <= 1 ? '#FF3B47' : d <= RISK_DAYS ? '#FF6A3D' : d <= 7 ? '#FBBF24' : '#AFAAA3'
          return (
            <button
              key={client.id}
              type="button"
              onClick={() => onOpen(client)}
              className="group flex min-w-[220px] items-center gap-3 rounded-[12px] border border-[#2A2A2E] bg-[#0B0B0C]/80 px-3 py-2.5 text-left transition hover:border-[#D7141F]/60 md:min-w-0"
            >
              <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-full border-2 font-display leading-none" style={{ borderColor: tone, color: tone }}>
                <span className="text-[16px]">{d < 0 ? '!' : d}</span>
                <span className="font-mono text-[7.5px] uppercase tracking-[0.08em]">{d < 0 ? 'passou' : d === 1 ? 'dia' : 'dias'}</span>
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[13px] text-[#F7F5F1]">{client.name}</b>
                <span className="block text-[11px]" style={{ color: tone }}>
                  {d < 0 ? `Terminou ${shortDate(client.termination)}` : d === 0 ? 'Termina hoje' : `Termina ${shortDate(client.termination)}`}
                </span>
              </span>
              <span className="shrink-0 rounded-full border border-[#2A2A2E] px-2.5 py-1 text-[11px] font-semibold text-[#DAD6CF] group-hover:border-[#D7141F] group-hover:text-white">Alterar</span>
            </button>
          )
        })}
      </div>
      {clients.length > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[12px] font-semibold text-[#FF8A90] hover:underline">
          {all ? 'Mostrar menos' : `Ver todos (${clients.length})`}
        </button>
      )}
    </section>
  )
}

function ClientCell({ client, onOpen }: { client: MockClient; onOpen: () => void }) {
  const health = client.health ?? (client.alert ? 'risk' : 'ok')
  const color = HEALTH_COLOR[health]
  const unlinked = health === 'unlinked'
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span
        className={cn('mt-[5px] shrink-0', health === 'risk' ? 'uc-lamp uc-lamp-blink' : health === 'ok' ? 'uc-lamp uc-lamp-soft' : 'uc-lamp')}
        style={{ color }}
        title={`${HEALTH_LABEL[health]} · ${client.healthReason ?? ''}`}
        aria-label={`Status: ${HEALTH_LABEL[health]}`}
      >
        {health === 'risk' && (
          <>
            <i />
            <i />
          </>
        )}
      </span>
      <div className="min-w-0">
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'block max-w-full truncate text-left text-[15px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7141F]',
            unlinked ? 'text-[#8FB6FF] hover:text-[#BFD4FF]' : 'text-[#F7F5F1] hover:text-[#F0333D]',
          )}
          title={unlinked ? 'Vincular esta conta a um cliente' : 'Abrir métricas, campanhas e criativos'}
        >
          {client.name}
        </button>
        {health === 'risk' && client.healthReason ? (
          <p className="mt-0.5 truncate text-[11px] font-semibold text-[#FF6B73]">{client.healthReason}</p>
        ) : (
          client.segment && <p className={cn('mt-0.5 truncate text-[11px]', unlinked ? 'text-[#5F8BD9]' : 'text-[#8E8A86]')}>{client.segment}</p>
        )}
      </div>
    </div>
  )
}

function TagsCell({ tags, onRemove, onAdd }: { tags: MockTag[]; onRemove: (tagId: string) => void; onAdd: () => void }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div className="flex max-w-full flex-wrap items-center gap-1">
        {tags.map((tag) => (
          <span
            key={tag.id}
            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-bold font-mono uppercase tracking-[0.04em]"
            style={{ borderColor: `${tag.color}66`, color: tag.color, background: `${tag.color}16` }}
          >
            {tag.name}
            <button
              type="button"
              onClick={() => onRemove(tag.id)}
              aria-label={`Remover tag ${tag.name}`}
              className="opacity-70 transition-opacity hover:opacity-100"
            >
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <button
        type="button"
        onClick={onAdd}
        aria-label="Adicionar tag"
        className="flex h-[16px] w-[16px] items-center justify-center text-[#86827D] transition-colors hover:text-[#ECE9E3]"
      >
        <Plus size={11} />
      </button>
    </div>
  )
}

function PillSelect({
  value,
  onChange,
  options,
  className,
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  className?: string
}) {
  return (
    <div className="relative w-full max-w-[118px]">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Situação do cliente"
        className={cn(
          'mb-0 h-[36px] w-full cursor-pointer appearance-none rounded-full border pl-4 pr-7 text-[11px] font-bold font-mono uppercase tracking-[0.08em] outline-none transition-colors focus:ring-2 focus:ring-[#D7141F]/40',
          className,
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[#0E0E10] text-[#ECE9E3]">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 opacity-70" />
    </div>
  )
}

function MiniSelect({
  value,
  onChange,
  options,
  className,
  muted = false,
  accent = false,
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  className?: string
  muted?: boolean
  accent?: boolean
}) {
  return (
    <div className={cn('relative w-full max-w-[148px]', className)}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Selecionar"
        className={cn(
          'mb-0 h-[36px] w-full cursor-pointer appearance-none truncate rounded-[5px] border border-[#2A2A2E] bg-[#0D0D0E] pl-2.5 pr-7 text-[11px] outline-none transition-colors focus:border-[#D7141F] focus:ring-2 focus:ring-[#D7141F]/20',
          muted ? 'text-[#8E8A86]' : accent ? 'text-[#F0333D]' : 'text-[#DCD8D1]',
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[#0E0E10] text-[#ECE9E3]">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86827D]" />
    </div>
  )
}

function EditorSelect({ value, editors, onChange }: { value: string; editors: string[]; onChange: (value: string) => void }) {
  const options = Array.from(new Set([...editors, value].filter(Boolean)))
  return (
    <div className="relative w-[76px] shrink-0">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Editor responsável"
        className="mb-0 h-[32px] w-full cursor-pointer appearance-none rounded-full border border-[#C8C2B8]/55 bg-[#C8C2B8]/15 pl-2.5 pr-5 text-[11px] font-semibold text-[#DAD4CA] outline-none focus:ring-2 focus:ring-[#C8C2B8]/40"
      >
        <option value="" className="bg-[#0E0E10] text-[#ECE9E3]">
          Editor…
        </option>
        {options.map((name) => (
          <option key={name} value={name} className="bg-[#0E0E10] text-[#ECE9E3]">
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={11} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#C8C2B8]" />
    </div>
  )
}

function FilterSelect({
  value,
  onChange,
  label,
  options,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  options: { value: string; label: string }[]
}) {
  return (
    <div className="relative min-w-[150px] flex-1 sm:flex-none">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className={cn(
          'mb-0 h-[42px] w-full cursor-pointer appearance-none rounded-[6px] border border-[#2A2A2E] bg-[#111113] pl-3.5 pr-8 text-[13px] outline-none transition-colors focus:border-[#D7141F] focus:ring-2 focus:ring-[#D7141F]/20 sm:w-[158px]',
          value ? 'text-[#ECE9E3]' : 'text-[#CFCBC4]',
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#86827D]" />
    </div>
  )
}

function NewClientModal({ onClose, onCreate }: { onClose: () => void; onCreate: (client: MockClient) => void }) {
  const [name, setName] = useState('')
  const [segment, setSegment] = useState('')
  const [situation, setSituation] = useState<Situation>('ativo')
  const canSave = name.trim().length > 0

  return (
    <Modal title="Novo cliente" description="Cadastro visual — não persiste dados nesta fase." onClose={onClose}>
      <div className="space-y-3">
        <div>
          <FieldLabel>Nome do cliente</FieldLabel>
          <TextInput value={name} onChange={setName} placeholder="Ex.: Padaria Modelo" autoFocus />
        </div>
        <div>
          <FieldLabel>Segmento</FieldLabel>
          <TextInput value={segment} onChange={setSegment} placeholder="Ex.: Padaria" />
        </div>
        <div>
          <FieldLabel>Situação inicial</FieldLabel>
          <TextSelect
            value={situation}
            onChange={(value) => setSituation(value as Situation)}
            options={Object.entries(SITUATION_LABEL).map(([value, label]) => ({ value, label }))}
          />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-[5px] border border-[#2A2A2E] px-4 py-2 text-[12px] font-semibold text-[#CFCBC4] hover:text-white">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => {
            if (!canSave) return
            onCreate({
              id: `cli-local-${Date.now()}`,
              name: name.trim(),
              segment: segment.trim(),
              situation,
              tags: [],
              spendMonth: 0,
              spendYesterday: 0,
              balance: null,
              daysLeft: null,
              termination: null,
              lastChange: new Date().toISOString(),
              alert: false,
              pixPaidAt: null,
              pixAmount: null,
              campaignState: 'nao_definido',
              routine: [],
              creativeStatus: 'nao_definido',
              deliveryState: 'pendente',
              editor: '',
              notePending: false,
            })
          }}
          className="rounded-[5px] bg-[#D7141F] px-4 py-2 text-[12px] font-bold text-[#FFFFFF] transition-colors hover:bg-[#F0333D] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Criar cliente
        </button>
      </div>
    </Modal>
  )
}

function PixModal({ client, onClose, onSave }: { client: MockClient; onClose: () => void; onSave: (amount: number) => void }) {
  const [amount, setAmount] = useState('')
  const numeric = Number(amount.replace(/\./g, '').replace(',', '.'))
  return (
    <Modal title="Registrar Pix" description={`${client.name} · apenas nesta demonstração`} onClose={onClose} width="max-w-sm">
      <FieldLabel>Valor (R$)</FieldLabel>
      <TextInput value={amount} onChange={setAmount} placeholder="2.400,00" autoFocus />
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-[5px] border border-[#2A2A2E] px-4 py-2 text-[12px] font-semibold text-[#CFCBC4] hover:text-white">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!Number.isFinite(numeric) || numeric <= 0}
          onClick={() => onSave(numeric)}
          className="rounded-[5px] bg-[#D7141F] px-4 py-2 text-[12px] font-bold text-[#FFFFFF] hover:bg-[#F0333D] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Registrar
        </button>
      </div>
    </Modal>
  )
}

function TagsModal({
  client,
  allTags,
  onClose,
  onToggle,
  onCreate,
}: {
  client: MockClient
  allTags: MockTag[]
  onClose: () => void
  onToggle: (tag: MockTag) => void
  onCreate: (name: string) => void
}) {
  const [name, setName] = useState('')
  return (
    <Modal title="Tags do cliente" description={`${client.name} · alterações locais`} onClose={onClose} width="max-w-sm">
      <div className="space-y-1">
        {allTags.map((tag) => {
          const checked = client.tags.some((item) => item.id === tag.id)
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => onToggle(tag)}
              className="flex w-full items-center justify-between gap-3 rounded-[5px] px-2 py-2 text-left text-[13px] text-[#CFCBC4] hover:bg-white/[0.04]"
            >
              <span className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: tag.color }} />
                {tag.name}
              </span>
              {checked && <Check size={14} className="text-[#D7141F]" />}
            </button>
          )
        })}
      </div>
      <div className="mt-3 border-t border-[#1C1C1F] pt-3">
        <FieldLabel>Criar nova tag</FieldLabel>
        <div className="flex gap-2">
          <TextInput value={name} onChange={setName} placeholder="Ex.: Reels" />
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              onCreate(name.trim())
              setName('')
            }}
            className="h-[42px] shrink-0 rounded-[5px] bg-[#D7141F] px-3 text-[12px] font-bold text-[#FFFFFF] disabled:opacity-45"
          >
            Criar
          </button>
        </div>
      </div>
    </Modal>
  )
}

const runsSales = (client: MockClient) => (client.campaigns ?? []).some((c) => c.kind === 'sales')

/** Custo por resultado de CADA objetivo que o cliente roda (compra, conversa, visita, engajamento…). */
function CostCell({ client }: { client: MockClient }) {
  const kinds = totalsByKind(client.campaigns ?? []).filter((t) => kindCost(t) != null)
  if (!kinds.length) {
    return (
      <div className="min-w-0">
        <p className="truncate text-[13px] font-bold tabular-nums text-[#F7F5F1]">{client.costPerResult == null ? '—' : formatBRL(client.costPerResult)}</p>
        <p className="mt-0.5 truncate text-[10px] text-[#86827D]">{(client.purchases ?? 0) > 0 ? `${client.purchases} ${pl(client.purchases, 'compra')} no pixel` : 'sem resultados no período'}</p>
      </div>
    )
  }
  return (
    <div className="min-w-0">
      {kinds.slice(0, 4).map((t) => (
        <p key={t.kind} className="truncate text-[12px] leading-[18px] text-[#DCD8D1]" title={KIND_LABEL[t.kind].cost}>
          <span className="mr-1">{KIND_LABEL[t.kind].emoji}</span>
          <b className="tabular-nums text-[#F7F5F1]">{formatBRL(kindCost(t)!)}</b>
          <span className="text-[#8E8A86]"> {KIND_LABEL[t.kind].cost.replace(/^Custo /, '').toLowerCase()}</span>
        </p>
      ))}
    </div>
  )
}

/** Resultados do período por tipo de campanha (maior gasto primeiro) + atalho para ver campanha a campanha. */
function ResultsCell({ client, onOpen }: { client: MockClient; onOpen: () => void }) {
  const list = client.campaigns ?? []
  if (!list.length) return <span className="text-[12px] text-[#6E6A66]">{client.accountsCount ? 'sem resultados no período' : '—'}</span>
  const kinds = totalsByKind(list)
  return (
    <button type="button" onClick={onOpen} className="block w-full min-w-0 rounded-md text-left hover:bg-white/[0.03]" title="Ver o resultado de cada campanha">
      {kinds.slice(0, 3).map((t) => {
        const cost = kindCost(t)
        const lbl = KIND_LABEL[t.kind]
        return (
          <p key={t.kind} className="truncate text-[12px] leading-[18px] text-[#DCD8D1]">
            <span className="mr-1">{lbl.emoji}</span>
            <b className="tabular-nums text-[#F7F5F1]">{t.result.toLocaleString('pt-BR')}</b> {t.result === 1 ? (ONE[t.kind] ?? lbl.result.toLowerCase()) : lbl.result.toLowerCase()}
            {t.kind === 'sales' && t.spend > 0 && t.revenue > 0 ? (
              <span className="text-[#34D399]"> · ROAS {(t.revenue / t.spend).toFixed(2).replace('.', ',')}x</span>
            ) : cost != null ? (
              <span className="text-[#8E8A86]"> · {formatBRL(cost)} cada</span>
            ) : null}
          </p>
        )
      })}
      <p className="mt-0.5 truncate text-[10px] font-semibold text-[#F0333D]">
        {list.length} {pl(list.length, 'campanha')}{kinds.length > 3 ? ` · +${kinds.length - 3} ${pl(kinds.length - 3, 'objetivo')}` : ''} · ver detalhes
      </p>
    </button>
  )
}

/** Cada campanha com o resultado do próprio objetivo e as métricas que importam para ele. */
function CampaignResultsModal({ client, onClose }: { client: MockClient; onClose: () => void }) {
  const list = client.campaigns ?? []
  const kinds = totalsByKind(list)
  return (
    <Modal
      title={`Resultados por campanha · ${client.name}`}
      description="Cada campanha mostra o resultado do próprio objetivo: vendas, conversas, visitas ao perfil, tráfego…"
      onClose={onClose}
      width="max-w-3xl"
    >
      <div className="hub-scrollbar max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        {kinds.map((t) => {
          const lbl = KIND_LABEL[t.kind]
          const camps = list.filter((c) => c.kind === t.kind)
          return (
            <section key={t.kind} className="rounded-[10px] border border-[#222225] bg-[#111113]">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1C1C1F] px-4 py-2.5">
                <p className="text-[13px] font-bold text-[#F7F5F1]">
                  <span className="mr-1.5">{lbl.emoji}</span>
                  {lbl.title}
                  <span className="ml-2 font-mono text-[10px] font-normal text-[#8E8A86]">
                    {camps.length} {pl(camps.length, 'campanha')} · gasto {formatBRL(t.spend)}
                  </span>
                </p>
              </header>
              <div className="divide-y divide-[#1C1C1F]">
                {camps.length > 1 && <CampaignBlock title="Total do tipo" c={{ ...t, id: `total-${t.kind}`, name: 'Total' }} total />}
                {camps.map((c) => (
                  <CampaignBlock key={c.id} title={c.name} c={c} />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </Modal>
  )
}

function CampaignBlock({ title, c, total }: { title: string; c: CampaignSummary; total?: boolean }) {
  return (
    <div className={cn('px-4 py-3', total && 'bg-[#0E0E10]')}>
      <div className="flex items-center justify-between gap-3">
        <p
          className={cn('min-w-0 truncate', total ? 'font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#8E8A86]' : 'text-[12px] font-semibold text-[#ECE9E3]')}
          title={title}
        >
          {title}
        </p>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#AFAAA3]">gasto {formatBRL(c.spend)}</span>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
        {detailsOf(c).map((d) => (
          <div key={d.label} className="min-w-0">
            <dt className="truncate text-[10px] text-[#8E8A86]">{d.label}</dt>
            <dd className={cn('truncate tabular-nums', d.strong ? 'text-[13px] font-bold text-[#F7F5F1]' : 'text-[12px] text-[#DCD8D1]')}>{d.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Corrige Pix/cartão por conta quando a Meta informa errado (a sincronização não desfaz). */
function FundingModal({ client, onClose, onSave }: { client: MockClient; onClose: () => void; onSave: (accountId: string, value: FundingValue | null) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  return (
    <Modal title={`Forma de pagamento · ${client.name}`} description="Se a Meta trouxe errado, corrija aqui. Automático volta a seguir a Meta." onClose={onClose} width="max-w-md">
      <div className="space-y-2">
        {(client.fundingAccounts ?? []).map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-3 rounded-[8px] border border-[#222225] bg-[#0B0B0C] px-3 py-2.5">
            <p className="min-w-0 truncate text-[12px] font-semibold text-[#ECE9E3]" title={a.name}>
              {a.name}
            </p>
            <FundingPicker
              meta={a.meta}
              override={a.override}
              disabled={busy === a.id}
              onChange={async (value) => {
                setBusy(a.id)
                await onSave(a.id, value)
                setBusy(null)
              }}
            />
          </div>
        ))}
      </div>
    </Modal>
  )
}

function LinksModal({ client, onClose, onCopy }: { client: MockClient; onClose: () => void; onCopy: (label: string) => void }) {
  const links = ['Cardápio', 'Relatório', 'Drive']
  return (
    <Modal title={`Links de ${client.name}`} description="Links fictícios usados apenas na demonstração visual." onClose={onClose} width="max-w-sm">
      <div className="space-y-2">
        {links.map((label) => (
          <div key={label} className="flex items-center justify-between gap-3 rounded-[5px] border border-[#222225] bg-[#0B0B0C] px-3 py-2">
            <span className="flex items-center gap-2 text-[12px] text-[#CFCBC4]">
              <Link2 size={13} className="text-[#D7141F]" />
              {label}
            </span>
            <button type="button" onClick={() => onCopy(label)} className="flex items-center gap-1 text-[11px] font-semibold text-[#F0333D] hover:text-[#FF8A90]">
              <Copy size={12} /> Copiar
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
