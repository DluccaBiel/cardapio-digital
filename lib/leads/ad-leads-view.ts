import type { SupabaseClient } from '@supabase/supabase-js'

/** Leads dos anúncios para o menu Prospecção (lidos com a sessão do usuário — RLS). */
export type AdLead = {
  id: string
  name: string
  phone: string
  clinic: string | null
  city: string | null
  procedure: string | null
  revenue: string | null
  budget: string | null
  timeline: string | null
  level: 'A' | 'B' | 'C'
  score: number | null
  page: string | null
  source: string | null
  campaign: string | null
  status: 'novo' | 'em_contato' | 'reuniao' | 'cliente' | 'descartado'
  notifiedAt: string | null
  notifyError: string | null
  contactedAt: string | null
  createdAt: string
}

export type AdLeadsView = { available: boolean; leads: AdLead[]; ready: { group: boolean; workspace: boolean } }

export async function loadAdLeads(db: SupabaseClient, ws: string): Promise<AdLeadsView> {
  const ready = { group: Boolean(process.env.LP_LEADS_GROUP), workspace: Boolean(process.env.LP_LEADS_WORKSPACE) }
  const { data, error } = await db
    .from('ad_leads')
    .select('id, name, phone, clinic, city, procedure, revenue, budget, timeline, level, score, page, utm, status, notified_at, notify_error, contacted_at, created_at')
    .eq('workspace_id', ws)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) return { available: false, leads: [], ready }
  return {
    available: true,
    ready,
    leads: (data ?? []).map((r: any) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      clinic: r.clinic,
      city: r.city,
      procedure: r.procedure,
      revenue: r.revenue,
      budget: r.budget,
      timeline: r.timeline,
      level: r.level,
      score: r.score ?? null,
      page: r.page,
      source: r.utm?.utm_source ?? (r.utm?.fbclid ? 'meta' : r.utm?.gclid ? 'google' : null),
      campaign: r.utm?.utm_campaign ?? null,
      status: r.status,
      notifiedAt: r.notified_at,
      notifyError: r.notify_error,
      contactedAt: r.contacted_at,
      createdAt: r.created_at,
    })),
  }
}
