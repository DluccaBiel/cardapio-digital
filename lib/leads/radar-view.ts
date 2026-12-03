import type { SupabaseClient } from '@supabase/supabase-js'
import { recipientsOf } from './contact'
import { spDayStartIso } from '../whatsapp/schedule'

/** Dados do radar para o menu Prospecção (lidos com a sessão do usuário — RLS). */
export type RadarLead = {
  id: string
  name: string
  phone: string
  city: string | null
  uf: string | null
  website: string | null
  status: string
  sources: string[]
  fichaAt: string | null
  atendidoAt: string | null
  /** E-mail de quem entrou em contato e por onde (ligar, whatsapp, atendido, painel). */
  contatoPor: string | null
  contatoCanal: string | null
  /** Quem recebeu a ficha. */
  enviadaPara: string[]
  foundAt: string
}

export type RadarView = {
  available: boolean // false = migration do radar ainda não aplicada
  settings: { enabled: boolean; days: number[]; start: string; end: string; dailyLimit: number }
  leads: RadarLead[]
  counts: { base: number; fichasHoje: number; aguardando: number; atendidos: number; total: number }
  ready: { mail: boolean; google: boolean; clock: boolean }
}

const DEFAULTS: RadarView['settings'] = { enabled: false, days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00', dailyLimit: 30 }

export async function loadRadarView(db: SupabaseClient, ws: string): Promise<RadarView> {
  const ready = {
    mail: Boolean(process.env.LEADS_MAIL_URL && process.env.LEADS_MAIL_TOKEN),
    google: Boolean(process.env.GOOGLE_PLACES_API_KEY),
    clock: Boolean(process.env.CRON_TICK_SECRET || process.env.CRON_SECRET),
  }
  const { data: s, error } = await db
    .from('sdr_settings')
    .select('radar_enabled, radar_days, radar_start, radar_end, radar_daily_limit')
    .eq('workspace_id', ws)
    .maybeSingle()
  const available = !error
  const settings = s
    ? {
        enabled: Boolean(s.radar_enabled),
        days: (s.radar_days as number[]) ?? DEFAULTS.days,
        start: String(s.radar_start ?? DEFAULTS.start).slice(0, 5),
        end: String(s.radar_end ?? DEFAULTS.end).slice(0, 5),
        dailyLimit: Number(s.radar_daily_limit ?? DEFAULTS.dailyLimit),
      }
    : DEFAULTS

  // O Supabase devolve no máximo 1000 linhas por consulta: busca em páginas (até 10 mil clínicas).
  const PAGE = 1000
  const data: Record<string, unknown>[] = []
  for (let from = 0; from < 10_000; from += PAGE) {
    const { data: page } = await db
      .from('prospect_leads')
      .select('id, name, phone, city, uf, website, status, qualification, found_at')
      .eq('workspace_id', ws)
      .eq('niche', 'health')
      .ilike('category', '%odont%')
      .order('found_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    data.push(...(page ?? []))
    if (!page || page.length < PAGE) break
  }
  const today = Date.parse(spDayStartIso())
  const leads: RadarLead[] = (data ?? []).map((r) => {
    const q = (r.qualification ?? {}) as Record<string, unknown>
    return {
      id: r.id as string,
      name: r.name as string,
      phone: r.phone as string,
      city: r.city as string | null,
      uf: r.uf as string | null,
      website: r.website as string | null,
      status: r.status as string,
      sources: Array.isArray(q.sources) ? (q.sources as string[]) : [],
      fichaAt: typeof q.ficha_at === 'string' ? q.ficha_at : null,
      atendidoAt: typeof q.atendido_at === 'string' ? q.atendido_at : null,
      contatoPor: typeof q.contato_por === 'string' ? q.contato_por : null,
      contatoCanal: typeof q.contato_canal === 'string' ? q.contato_canal : null,
      enviadaPara: recipientsOf(q),
      foundAt: r.found_at as string,
    }
  })
  // Ordem: aguardando contato primeiro (ficha mais recente no topo), depois a base, depois o resto.
  const rank = (s: string) => (s === 'na_fila' ? 0 : s === 'novo' ? 1 : 2)
  leads.sort((a, b) => rank(a.status) - rank(b.status) || (b.fichaAt ?? b.foundAt).localeCompare(a.fichaAt ?? a.foundAt))
  return {
    available,
    settings,
    leads,
    ready,
    counts: {
      base: leads.filter((l) => l.status === 'novo').length,
      fichasHoje: leads.filter((l) => l.fichaAt && Date.parse(l.fichaAt) >= today).length,
      aguardando: leads.filter((l) => l.status === 'na_fila').length,
      atendidos: leads.filter((l) => l.status === 'contatado' || l.status === 'respondeu').length,
      total: leads.length,
    },
  }
}
