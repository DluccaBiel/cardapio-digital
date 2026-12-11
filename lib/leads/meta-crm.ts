/**
 * Integração CRM → Meta (API de Conversões, "Conversion Leads").
 *
 * Cada etapa do funil dos Leads dos anúncios vira um evento no conjunto de dados (dataset/pixel) da Meta,
 * para a Meta aprender QUAIS leads viram reunião e cliente e otimizar as campanhas para eles.
 *
 *   lead chegou (LP)        → "Lead"
 *   lead A (diagnóstico)    → "Lead qualificado"
 *   Em contato              → "Em contato"
 *   Reunião marcada         → "Reunião marcada"
 *   Virou cliente           → "Cliente"
 *   Descartado              → nada (a Meta não precisa de evento negativo)
 *
 * Env (servidor, Vercel): META_CAPI_DATASET_ID (id do conjunto de dados/pixel) e META_CAPI_TOKEN
 * (token de acesso gerado em Gerenciador de Eventos → Configurações → API de Conversões).
 * Opcional: META_CAPI_TEST_CODE (aparece em "Testar eventos", nada conta para as campanhas).
 *
 * LGPD: telefone, nome e cidade só saem daqui em SHA-256 (exigência da Meta). Nada pessoal vai para log
 * nem para o audit_log — só o nome do evento e ok/erro.
 */
import { createHash } from 'node:crypto'
import { graphBase } from '../meta/graph'

const LP_BASE = 'https://undercut-lp.vercel.app'

/** A pessoa recusou os cookies na LP: nada dela vai para a Meta (nem pelo servidor). */
export const refusedTracking = (utm: Record<string, string> | null) => utm?.cookies === 'nao'

export type CrmStage = 'novo' | 'em_contato' | 'reuniao' | 'cliente' | 'descartado'

export const STAGE_EVENT: Record<CrmStage, string | null> = {
  novo: 'Lead',
  em_contato: 'Em contato',
  reuniao: 'Reunião marcada',
  cliente: 'Cliente',
  descartado: null,
}
export const QUALIFIED_EVENT = 'Lead qualificado'
/** Nome do mesmo evento no pixel da LP (para a Meta juntar navegador + servidor). */
export const PIXEL_QUALIFIED = 'LeadQualificado'

export type CrmLead = {
  id: string
  name: string
  phone: string // só dígitos, sem 55
  city: string | null
  level: 'A' | 'B' | 'C'
  score: number | null
  utm: Record<string, string> | null
  page?: string | null // caminho da LP (/facetas…), para o event_source_url
  created_at: string
}

/** Só o que a requisição da LP traz (melhora a correspondência do evento "Lead"). */
export type ClientHints = { ip?: string | null; userAgent?: string | null }

export function capiConfig(): { datasetId: string; token: string; version: string; testCode: string | null } | null {
  const datasetId = process.env.META_CAPI_DATASET_ID?.trim() ?? ''
  const token = process.env.META_CAPI_TOKEN?.trim() ?? ''
  if (!/^\d{5,25}$/.test(datasetId) || token.length < 20) return null
  const version = /^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION ?? '') ? process.env.META_GRAPH_VERSION! : 'v23.0'
  const testCode = process.env.META_CAPI_TEST_CODE?.trim() || null
  return { datasetId, token, version, testCode }
}

const sha = (v: string) => createHash('sha256').update(v).digest('hex')

/** Normalização da Meta: minúsculas, sem acento/espaço/pontuação. */
export function normText(v: string): string {
  return v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

/** Telefone com DDI (55) e só dígitos, como a Meta pede antes do hash. */
export function normPhone(digits: string): string {
  const d = digits.replace(/\D/g, '')
  return d.startsWith('55') && d.length > 11 ? d : `55${d}`
}

/** _fbc a partir do fbclid do anúncio (formato fb.1.<ms do clique>.<fbclid>). */
export function fbcFrom(utm: Record<string, string> | null, createdAt: string): string | null {
  if (utm?.fbc && /^fb\.\d\.\d+\./.test(utm.fbc)) return utm.fbc
  const id = utm?.fbclid
  if (!id) return null
  const ms = Date.parse(createdAt)
  return `fb.1.${Number.isFinite(ms) ? ms : Date.now()}.${id}`
}

export function buildEvent(lead: CrmLead, eventName: string, now = new Date(), hints: ClientHints = {}) {
  const parts = lead.name.trim().split(/\s+/)
  const fn = normText(parts[0] ?? '')
  const ln = parts.length > 1 ? normText(parts[parts.length - 1]!) : ''
  const ct = lead.city ? normText(lead.city.split(/[-/,]/)[0] ?? '') : ''
  const user_data: Record<string, unknown> = {
    ph: [sha(normPhone(lead.phone))],
    country: [sha('br')],
    external_id: [sha(lead.id)],
  }
  if (fn) user_data.fn = [sha(fn)]
  if (ln) user_data.ln = [sha(ln)]
  if (ct) user_data.ct = [sha(ct)]
  const fbc = fbcFrom(lead.utm, lead.created_at)
  if (fbc) user_data.fbc = fbc
  if (lead.utm?.fbp && /^fb\.\d\.\d+\.\d+$/.test(lead.utm.fbp)) user_data.fbp = lead.utm.fbp
  if (hints.ip) user_data.client_ip_address = hints.ip
  if (hints.userAgent) user_data.client_user_agent = hints.userAgent.slice(0, 400)

  // O "Lead" da LP é o MESMO evento que o pixel dispara no cronômetro: mesmo event_id (eid gerado na página)
  // e action_source website → a Meta junta os dois e conta UM resultado (sem eid = evento do CRM, como antes).
  // O "Lead qualificado" da LP também sai do cronômetro: no pixel é LeadQualificado com eventID <eid>:LeadQualificado.
  const web = (eventName === 'Lead' || eventName === QUALIFIED_EVENT) && Boolean(lead.utm?.eid && /^[A-Za-z0-9-]{8,64}$/.test(lead.utm.eid))
  return {
    event_name: web && eventName === QUALIFIED_EVENT ? PIXEL_QUALIFIED : eventName,
    event_time: Math.floor(now.getTime() / 1000),
    // mesmo lead + mesma etapa = mesmo id → a Meta descarta repetição (ex.: status mudado e desfeito)
    event_id: web ? (eventName === QUALIFIED_EVENT ? `${lead.utm!.eid!}:${PIXEL_QUALIFIED}` : lead.utm!.eid!) : `${lead.id}:${eventName}`,
    action_source: web ? 'website' : 'system_generated',
    ...(web ? { event_source_url: `${LP_BASE}${(lead.page || '/').slice(0, 60)}` } : {}),
    user_data,
    custom_data: {
      event_source: 'crm',
      lead_event_source: 'Undercut',
      lead_level: lead.level,
      ...(lead.score != null ? { lead_score: lead.score } : {}),
      // versão da 1ª tela da LP no teste A/B (mesmo parâmetro do pixel)
      ...(/^[AB]$/.test(lead.utm?.versao || '') ? { versao: lead.utm!.versao } : {}),
    },
  }
}

export type CapiResult = { ok: true; events: string[] } | { ok: false; events: string[]; error: string } | { ok: 'off' }

/** Manda os eventos para o dataset. Nunca lança: devolve ok/erro (sem dados pessoais na mensagem). */
export async function sendCrmEvents(lead: CrmLead, eventNames: string[], hints: ClientHints = {}, fetchImpl: typeof fetch = fetch): Promise<CapiResult> {
  const cfg = capiConfig()
  if (!cfg) return { ok: 'off' }
  const names = eventNames.filter(Boolean)
  if (!names.length) return { ok: true, events: [] }
  const now = new Date()
  // token no corpo (não na URL) para não aparecer em log de requisição
  const body: Record<string, unknown> = { data: names.map((n) => buildEvent(lead, n, now, n === 'Lead' ? hints : {})), access_token: cfg.token }
  if (cfg.testCode) body.test_event_code = cfg.testCode
  try {
    const res = await fetchImpl(`${graphBase()}/${cfg.version}/${cfg.datasetId}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    const json = (await res.json().catch(() => ({}))) as { events_received?: number; error?: { message?: string; code?: number } }
    if (!res.ok || json.error) {
      const msg = (json.error?.message ?? `HTTP ${res.status}`).replace(/access_token=[^&\s]+/g, 'access_token=***').slice(0, 200)
      return { ok: false, events: names, error: `Meta recusou: ${msg}` }
    }
    return { ok: true, events: names }
  } catch (e) {
    return { ok: false, events: names, error: e instanceof Error && e.name === 'TimeoutError' ? 'A Meta não respondeu em 8 s.' : 'Sem conexão com a Meta.' }
  }
}

/** Eventos de um lead que acabou de chegar. */
export function eventsForNew(_level: CrmLead['level']): string[] {
  // Decidido em 10/12/2026: todo lead que chega ao cronômetro é "qualificado" (não só o A).
  return ['Lead', QUALIFIED_EVENT]
}
