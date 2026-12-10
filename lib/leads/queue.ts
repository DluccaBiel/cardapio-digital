/**
 * Prospecção automática de clínicas odontológicas (inspirada no Radar do Nexo) — SOMENTE servidor.
 *
 *   fontes  → prospect_leads (niche 'health', categoria odontológica). Telefone é único por workspace:
 *             a mesma clínica NUNCA entra duas vezes. Quem já é cliente é pulado.
 *   fila    → dentro da janela (padrão 10h–18h, seg–sex) e do limite diário (padrão 30), espaçado ao
 *             longo do dia, envia por e-mail ao DONO a ficha do próximo lead (BANT + aberturas + botões).
 *   status  → novo → na_fila (ficha enviada, aguardando você) → contatado ("Marcar como atendido",
 *             no e-mail ou no menu Prospecção) → respondeu / opt_out / invalido.
 *
 * Configuração PRÓPRIA em sdr_settings.radar_* (migration 20261130120000_lead_radar.sql) — separada de
 * prospect_enabled, que liga o robô do SDR a mandar WhatsApp sozinho. O radar nunca contata o lead.
 * Leads do radar não usam prospect_searches/search_id (o robô do SDR inscreveria esses leads no 1º contato).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { brand } from '@undercut/brand'
import { normalizeBrPhone } from '../sdr/providers/osm'
import { searchPlaces } from '../sdr/providers/places'
import { spDayStartIso, spParts } from '../whatsapp/schedule'
import { contactUrl, recipientsOf } from './contact'
import { leadBriefingEmail, type LeadBrief } from './briefing'

export const DENTAL_CATEGORY = 'Clínica odontológica'

/** Regiões padrão: DF (regiões administrativas) + entorno (GO). Editável no menu Prospecção. */
export const DEFAULT_REGIONS: { city: string; uf: string }[] = [
  ...['Asa Sul', 'Asa Norte', 'Lago Sul', 'Lago Norte', 'Sudoeste', 'Noroeste', 'Águas Claras', 'Taguatinga', 'Guará', 'Ceilândia', 'Samambaia', 'Gama', 'Sobradinho', 'Vicente Pires', 'Jardim Botânico', 'Park Way', 'Cruzeiro', 'Núcleo Bandeirante', 'Riacho Fundo', 'Recanto das Emas', 'Santa Maria', 'São Sebastião', 'Planaltina'].map((city) => ({ city, uf: 'DF' })),
  ...['Valparaíso de Goiás', 'Luziânia', 'Águas Lindas de Goiás', 'Formosa', 'Novo Gama', 'Cidade Ocidental'].map((city) => ({ city, uf: 'GO' })),
]

export type LeadsConfig = {
  enabled: boolean
  days: number[]
  start: string // HH:MM
  end: string // HH:MM
  dailyLimit: number
  regions: { city: string; uf: string | null }[]
  /** Última busca no Google por região ("cidade|UF" → ISO). */
  searched: Record<string, string>
}

export type LeadsTickResult = { sent: number; sourced: number; note: string | null }

const hhmm = (t: string | null | undefined, fb: string) => (t ? String(t).slice(0, 5) : fb)

export async function readLeadsConfig(db: SupabaseClient, ws: string): Promise<LeadsConfig> {
  const { data: s } = await db
    .from('sdr_settings')
    .select('radar_enabled, radar_days, radar_start, radar_end, radar_daily_limit, radar_regions, radar_state')
    .eq('workspace_id', ws)
    .maybeSingle()
  const regions = Array.isArray(s?.radar_regions) && (s!.radar_regions as unknown[]).length ? (s!.radar_regions as LeadsConfig['regions']) : DEFAULT_REGIONS
  const state = (s?.radar_state ?? {}) as { searched?: Record<string, string> }
  return {
    enabled: Boolean(s?.radar_enabled),
    days: (s?.radar_days as number[] | undefined) ?? [1, 2, 3, 4, 5],
    start: hhmm(s?.radar_start as string, '10:00'),
    end: hhmm(s?.radar_end as string, '18:00'),
    dailyLimit: Number(s?.radar_daily_limit ?? 30),
    regions,
    searched: state.searched ?? {},
  }
}

/** Dentro do dia/horário configurado (America/Sao_Paulo)? */
export function inWindow(cfg: Pick<LeadsConfig, 'days' | 'start' | 'end'>, now = new Date()): boolean {
  const p = spParts(now)
  return cfg.days.includes(p.dow) && p.time >= cfg.start && p.time < cfg.end
}

/**
 * Espaço entre fichas para o limite caber na janela: 85% de (janela ÷ limite) — o relógio bate de 5 em 5 min,
 * então 8 h / 30 = 16 min vira 13,6 min e as fichas saem a cada ~15 min (30 no dia). Mínimo 3 min.
 */
export function spacingMs(cfg: Pick<LeadsConfig, 'start' | 'end' | 'dailyLimit'>): number {
  const [sh, sm] = cfg.start.split(':').map(Number)
  const [eh, em] = cfg.end.split(':').map(Number)
  const minutes = Math.max(30, (eh! * 60 + em!) - (sh! * 60 + sm!))
  return Math.max(3 * 60_000, Math.floor((minutes * 60_000 * 0.85) / Math.max(1, cfg.dailyLimit)))
}

const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

/** Link assinado para "Marcar como atendido" direto do e-mail (sem login). */
export function attendedSig(leadId: string): string | null {
  const key = process.env.LEADS_MAIL_TOKEN?.trim()
  return key ? createHmac('sha256', key).update(`${leadId}:atendido`).digest('hex').slice(0, 40) : null
}
export function attendedSigOk(leadId: string, sig: string): boolean {
  const want = attendedSig(leadId)
  return Boolean(want && sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want)))
}
export function attendedUrl(leadId: string): string | null {
  const sig = attendedSig(leadId)
  const base = (process.env.HUB_PUBLIC_URL?.trim() || brand.baseUrl).replace(/\/+$/, '')
  return sig ? `${base}/api/leads/${leadId}/atendido?s=${sig}` : null
}

type MailResult = { ok: true; emails?: string[] } | { ok: false; error: string }
export type PersonalMail = { to: string; html: string; text: string }

/** Quem recebe as fichas: dono da conta + equipe fixa (a lista mora só no Apps Script). */
export async function leadRecipients(): Promise<{ ok: true; emails: string[] } | { ok: false; error: string }> {
  const r = await callMailBridge({ action: 'equipe' })
  if (!r.ok) return r
  const emails = Array.from(new Set((r.emails ?? []).map((e) => String(e).trim().toLowerCase()).filter(Boolean)))
  return emails.length ? { ok: true, emails } : { ok: false, error: 'Nenhum e-mail para receber as fichas.' }
}

/** Uma ficha, um e-mail por pessoa (cada um com os próprios botões). */
export const sendLeadMails = (subject: string, messages: PersonalMail[]) => callMailBridge({ subject, messages })

/** Um e-mail para o dono + equipe fixa (mesma ficha para todos). Plano B dos leads dos anúncios. */
export const sendTeamMail = (subject: string, html: string, text: string) => callMailBridge({ subject, html, text })

/** Ponte do Apps Script (LEADS_MAIL_URL + LEADS_MAIL_TOKEN). */
async function callMailBridge(payload: Record<string, unknown>): Promise<MailResult> {
  const url = process.env.LEADS_MAIL_URL?.trim()
  const token = process.env.LEADS_MAIL_TOKEN?.trim()
  if (!url || !token) return { ok: false, error: 'Envio de fichas não configurado (LEADS_MAIL_URL/LEADS_MAIL_TOKEN).' }
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, token }), redirect: 'follow', signal: AbortSignal.timeout(30_000) })
    const body = await res.text()
    let json: { ok?: boolean; error?: string; emails?: string[] } | null = null
    try {
      json = JSON.parse(body)
    } catch {
      json = null
    }
    if (json?.ok) return { ok: true, emails: json.emails }
    return { ok: false, error: json?.error ?? (/autoriz|authoriz/i.test(body) ? 'Apps Script sem autorização de envio.' : `Apps Script respondeu ${res.status}.`) }
  } catch {
    return { ok: false, error: 'Apps Script fora do ar ou inacessível.' }
  }
}

export type LeadRow = {
  id: string
  name: string
  phone: string
  category: string | null
  city: string | null
  uf: string | null
  address: string | null
  website: string | null
  status: string
  qualification: Record<string, unknown> | null
}

/** Ficha a partir do lead (dados da Receita/Google guardados em qualification). */
export function briefFromLead(l: LeadRow): LeadBrief {
  const q = (l.qualification ?? {}) as Record<string, any>
  return {
    name: l.name,
    category: l.category,
    city: l.city,
    uf: l.uf,
    address: l.address,
    phone: l.phone,
    website: l.website,
    instagram: q.instagram ?? null,
    cnpj: q.cnpj ?? null,
    partners: Array.isArray(q.partners) ? q.partners : null,
    openedAt: q.openedAt ?? null,
    capital: typeof q.capital === 'number' ? q.capital : null,
    size: q.size ?? null,
    googleRating: typeof q.googleRating === 'number' ? q.googleRating : null,
    googleReviews: typeof q.googleReviews === 'number' ? q.googleReviews : null,
    adsActive: typeof q.adsActive === 'boolean' ? q.adsActive : null,
    sources: Array.isArray(q.sources) ? q.sources : [],
  }
}

export const regionKey = (r: { city: string; uf: string | null }) => `${r.city}|${r.uf ?? ''}`

/** Próxima região a buscar: nunca buscada primeiro, depois a mais antiga; a mesma só de novo após 7 dias. */
export function nextRegion(cfg: Pick<LeadsConfig, 'regions' | 'searched'>, now = Date.now()) {
  const when = (r: LeadsConfig['regions'][number]) => Date.parse(cfg.searched[regionKey(r)] ?? '') || 0
  const pick = [...cfg.regions].sort((a, b) => when(a) - when(b))[0]
  return pick && now - when(pick) >= 7 * 86_400_000 ? pick : null
}

/** Busca clínicas novas no Google (se houver chave) na próxima região da lista. */
export async function sourceFromGoogle(db: SupabaseClient, ws: string, cfg: LeadsConfig): Promise<number> {
  if (!process.env.GOOGLE_PLACES_API_KEY) return 0
  const pick = nextRegion(cfg)
  if (!pick) return 0
  const where = `${pick.city}${pick.uf ? `, ${pick.uf}` : ''}`
  // Marca a região antes (duas chamadas simultâneas não buscam a mesma).
  const searched = { ...cfg.searched, [regionKey(pick)]: new Date().toISOString() }
  await db.from('sdr_settings').update({ radar_state: { searched } }).eq('workspace_id', ws)
  cfg.searched = searched

  const seen = new Map<string, { name: string; phone: string; address: string | null; website: string | null; placeId: string; rating: number | null; reviews: number | null }>()
  for (const q of [`dentista em ${where}`, `clínica odontológica em ${where}`]) {
    for (const p of await searchPlaces(q)) {
      const phone = normalizeBrPhone(p.phone)
      if (!phone || seen.has(phone) || !/(dent|odont)/i.test(`${p.types.join(' ')} ${p.displayName.text}`)) continue
      seen.set(phone, { name: p.displayName.text.slice(0, 200), phone, address: p.address?.slice(0, 200) || null, website: p.website, placeId: p.placeId, rating: p.rating, reviews: p.userRatingCount })
    }
  }
  const rows = Array.from(seen.values()).map((x) => ({
    workspace_id: ws,
    source: 'manual',
    external_id: `google:${x.placeId}`.slice(0, 200),
    name: x.name,
    phone: x.phone,
    niche: 'health',
    category: DENTAL_CATEGORY,
    city: pick.city,
    uf: pick.uf,
    address: x.address,
    website: x.website?.slice(0, 300) ?? null,
    status: 'novo',
    qualification: { radar: true, sources: ['Google'], googlePlaceId: x.placeId, googleRating: x.rating, googleReviews: x.reviews },
  }))
  if (!rows.length) return 0
  const { data } = await db.from('prospect_leads').upsert(rows, { onConflict: 'workspace_id,phone', ignoreDuplicates: true }).select('id')
  return data?.length ?? 0
}

/** Um ciclo: completa a base se estiver acabando e envia a próxima ficha se estiver na hora. */
/** Rodízio: a próxima clínica vai para quem recebeu menos hoje (empate: ordem da equipe). */
export function nextRecipient(team: string[], sentToday: string[][]): string | null {
  const count = (e: string) => sentToday.filter((list) => list.includes(e)).length
  return team.reduce<string | null>((best, e) => (best === null || count(e) < count(best) ? e : best), null)
}

async function isManaged(db: SupabaseClient, ws: string): Promise<boolean> {
  const { data, error } = await db.from('workspace_accesses').select('id').eq('workspace_id', ws).maybeSingle()
  return !error && Boolean(data)
}

export async function leadsTick(db: SupabaseClient, ws: string, opts: { force?: boolean; to?: string[] } = {}): Promise<LeadsTickResult> {
  const cfg = await readLeadsConfig(db, ws)
  const out: LeadsTickResult = { sent: 0, sourced: 0, note: null }
  // O radar usa o e-mail da equipe do ADM: nunca roda em workspace de acesso.
  if (await isManaged(db, ws)) return { ...out, note: 'Radar indisponível neste workspace.' }
  if (!cfg.enabled && !opts.force) return { ...out, note: 'Prospecção automática desligada.' }

  const dental = () => db.from('prospect_leads').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('niche', 'health').ilike('category', '%odont%')
  const { count: pending } = await dental().eq('status', 'novo')
  if ((pending ?? 0) < cfg.dailyLimit * 2) out.sourced = await sourceFromGoogle(db, ws, cfg).catch(() => 0)

  if (!opts.force && !inWindow(cfg)) return { ...out, note: `Fora da janela (${cfg.start}–${cfg.end}).` }

  const dayStart = spDayStartIso()
  const { data: today } = await db
    .from('prospect_leads')
    .select('qualification')
    .eq('workspace_id', ws)
    .gte('qualification->>ficha_at', dayStart)
    .limit(500)
  const times = (today ?? []).map((r) => Date.parse(((r.qualification ?? {}) as Record<string, string>).ficha_at ?? '')).filter(Number.isFinite)
  if (times.length >= cfg.dailyLimit) return { ...out, note: `Limite de ${cfg.dailyLimit} fichas hoje atingido.` }
  if (!opts.force && !opts.to && times.length && Date.now() - Math.max(...times) < spacingMs(cfg)) return { ...out, note: 'Aguardando o intervalo entre fichas.' }

  // Cada clínica vai para UMA pessoa. `to` = reposição na hora para quem acabou de entrar em contato.
  const team = opts.to ? { ok: true as const, emails: opts.to.slice(0, 1) } : await leadRecipients()
  if (!team.ok) return { ...out, note: team.error }
  const turn = opts.to ? team.emails[0] : nextRecipient(team.emails, (today ?? []).map((r) => recipientsOf(r.qualification as Record<string, unknown>)))
  if (!turn) return { ...out, note: 'Nenhum e-mail para receber as fichas.' }
  const to = [turn]

  // Telefones de quem já é cliente (nunca abordar).
  const { data: clients } = await db.from('clients').select('phone, whatsapp').eq('workspace_id', ws)
  const clientPhones = new Set((clients ?? []).flatMap((c) => [digits(c.phone), digits(c.whatsapp)]).filter((d) => d.length >= 10).map((d) => d.slice(-10)))

  const { data: next } = await db
    .from('prospect_leads')
    .select('id, name, phone, category, city, uf, address, website, status, qualification')
    .eq('workspace_id', ws)
    .eq('niche', 'health')
    .ilike('category', '%odont%')
    .eq('status', 'novo')
    .order('score', { ascending: false, nullsFirst: false })
    .order('found_at', { ascending: true })
    .limit(10)
  for (const l of (next ?? []) as LeadRow[]) {
    const q = { ...(l.qualification ?? {}) }
    if (clientPhones.has(digits(l.phone).slice(-10))) {
      await db.from('prospect_leads').update({ status: 'invalido', qualification: { ...q, motivo: 'Já é cliente' } }).eq('workspace_id', ws).eq('id', l.id).eq('status', 'novo')
      continue
    }
    // Reserva atômica (duas chamadas simultâneas não enviam a mesma ficha).
    const fichaAt = new Date().toISOString()
    const { data: claimed } = await db.from('prospect_leads').update({ status: 'na_fila', qualification: { ...q, ficha_at: fichaAt, enviada_para: to } }).eq('workspace_id', ws).eq('id', l.id).eq('status', 'novo').select('id')
    if (!claimed?.length) continue

    const brief = briefFromLead(l)
    const mails = to.map((to) => ({
      to,
      ...leadBriefingEmail(brief, { solo: true, callLink: contactUrl(l.id, to, 'ligar'), whatsappLink: contactUrl(l.id, to, 'whatsapp'), attendedUrl: contactUrl(l.id, to, 'atendido') }),
    }))
    const r = await sendLeadMails(mails[0]!.subject, mails.map(({ to, html, text }) => ({ to, html, text })))
    if (r.ok) {
      out.sent = 1
      return out
    }
    // Cota do Gmail esgotada: não é culpa do lead — volta para a fila sem contar erro (amanhã segue).
    if (/cota/i.test(r.error)) {
      await db.from('prospect_leads').update({ status: 'novo', qualification: q }).eq('workspace_id', ws).eq('id', l.id)
      return { ...out, note: 'Cota diária do Gmail esgotada — continua amanhã.' }
    }
    // Falhou: devolve para a fila (tenta de novo no próximo ciclo; após 3 erros, para).
    const tries = Number(q.ficha_erros ?? 0) + 1
    const rest = { ...q }
    delete (rest as Record<string, unknown>).ficha_at
    await db
      .from('prospect_leads')
      .update({ status: tries >= 3 ? 'invalido' : 'novo', qualification: { ...rest, ficha_erros: tries, ficha_ultimo_erro: r.error, ...(tries >= 3 ? { motivo: 'Falha ao enviar a ficha' } : {}) } })
      .eq('workspace_id', ws)
      .eq('id', l.id)
    return { ...out, note: r.error }
  }
  return { ...out, note: (pending ?? 0) === 0 ? 'Sem clínicas novas na base — importe a Receita ou cadastre a chave do Google.' : null }
}
