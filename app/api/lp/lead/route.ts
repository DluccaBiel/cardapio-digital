import { waitUntil } from '@vercel/functions'
import { audit } from '../../../../lib/audit'
import { eventsForNew } from '../../../../lib/leads/meta-crm'
import { pushLeadToMeta } from '../../../../lib/leads/meta-crm-run'
import { adLeadSchema, classifyLead, allowedOrigins, brPhone, pickUtm } from '../../../../lib/leads/ad-leads'
import { deliverLead, emailLead, EMAILED } from '../../../../lib/leads/ad-leads-send'
import { createAdminClient } from '../../../../lib/supabaseAdmin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST /api/lp/lead — formulário da LP de saúde (público, só das origens aceitas).
 * Grava em ad_leads (menu Prospecção → Leads dos anúncios) e manda a ficha no grupo da equipe.
 * Responde { ok, whatsapp } — ok = lead guardado; whatsapp = ficha entregue no grupo.
 */
function cors(origin: string | null) {
  const ok = origin && allowedOrigins().includes(origin)
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } : null
}

export async function OPTIONS(req: Request) {
  const h = cors(req.headers.get('origin'))
  return new Response(null, { status: h ? 204 : 403, headers: h ?? {} })
}

export async function POST(req: Request) {
  const h = cors(req.headers.get('origin'))
  if (!h) return Response.json({ ok: false, error: 'origem não aceita' }, { status: 403 })
  const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { ...h, 'Cache-Control': 'no-store' } })

  const raw = await req.text().catch(() => '')
  if (raw.length > 6000) return json(413, { ok: false, error: 'grande demais' })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return json(400, { ok: false, error: 'json inválido' })
  }
  const p = adLeadSchema.safeParse(body)
  if (!p.success) return json(400, { ok: false, error: 'dados inválidos' })
  const l = p.data
  const phone = brPhone(l.telefone)
  if (!phone) return json(400, { ok: false, error: 'telefone inválido' })
  if (l.site) return json(200, { ok: true, whatsapp: true }) // robô: finge que deu certo e não grava

  const slug = process.env.LP_LEADS_WORKSPACE?.trim()
  if (!slug) return json(503, { ok: false, error: 'destino não configurado' })
  const db = createAdminClient()
  const { data: ws } = await db.from('workspaces').select('id').eq('slug', slug).maybeSingle()
  if (!ws) return json(503, { ok: false, error: 'destino não configurado' })

  // Freio contra abuso: no máximo 40 leads em 10 minutos no workspace.
  const since = new Date(Date.now() - 10 * 60_000).toISOString()
  const { count } = await db.from('ad_leads').select('id', { count: 'exact', head: true }).eq('workspace_id', ws.id).gte('created_at', since)
  if ((count ?? 0) >= 40) return json(429, { ok: false, error: 'muitos envios' })

  // Mesmo telefone nos últimos 30 min: atualiza a ficha existente, avisa de novo só se ainda não tinha chegado.
  const { data: prev } = await db
    .from('ad_leads')
    .select('id, notified_at')
    .eq('workspace_id', ws.id)
    .eq('phone', phone)
    .gte('created_at', new Date(Date.now() - 30 * 60_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const cls = classifyLead(l)
  const row = {
    name: l.nome,
    phone,
    clinic: l.clinica || null,
    city: l.cidade || null,
    procedure: l.procedimento || null,
    revenue: l.faturamento || null,
    budget: l.verba || null,
    timeline: l.prazo || null,
    level: cls.nivel,
    score: cls.total,
    page: l.pagina || null,
    utm: pickUtm(l.origem),
  }
  let id: string
  if (prev) {
    await db.from('ad_leads').update(row).eq('id', prev.id)
    id = prev.id
    if (prev.notified_at) return json(200, { ok: true, whatsapp: true, repetido: true })
  } else {
    const { data: ins, error } = await db.from('ad_leads').insert({ ...row, workspace_id: ws.id }).select('id').single()
    if (error || !ins) return json(500, { ok: false, error: 'não consegui guardar' })
    id = ins.id
  }

  // Se o WhatsApp estiver fora, o lead fica guardado com o motivo e o relógio reenvia (retryUndelivered).
  const reason = await deliverLead(ws.id, l, phone, new Date(), Boolean(prev))
  const sent = reason === null
  // Plano B: o grupo falhou → e-mail na hora para o dono + equipe (ninguém fica sem ser avisado).
  const mailed = sent ? false : await emailLead(l, phone, new Date(), reason!)
  await db.from('ad_leads').update(sent ? { notified_at: new Date().toISOString(), notify_error: null } : { notify_error: reason!.slice(0, 280) + (mailed ? EMAILED : '') }).eq('id', id)
  // CRM → Meta: só lead novo (repetição em 30 min não conta de novo). Em segundo plano, não atrasa a LP.
  if (!prev) {
    const hints = { ip: (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || null, userAgent: req.headers.get('user-agent') }
    waitUntil(pushLeadToMeta(ws.id, id, eventsForNew(cls.nivel), hints).catch(() => undefined))
  }
  await audit({ workspaceId: ws.id, actorType: 'system', actorId: null, action: 'ad_lead.received', entityType: 'ad_lead', entityId: id, metadata: { level: cls.nivel, whatsapp: sent, email: mailed } })
  return json(200, { ok: true, whatsapp: sent, email: mailed })
}
