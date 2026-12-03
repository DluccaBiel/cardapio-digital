import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import { audit } from '../../../../../lib/audit'
import { callUrl, fmtPhoneBr, whatsappUrl } from '../../../../../lib/leads/briefing'
import { CHANNELS, contactOwner, recipientsOf, type Channel } from '../../../../../lib/leads/contact'
import { briefFromLead, leadsTick, type LeadRow } from '../../../../../lib/leads/queue'
import { createAdminClient } from '../../../../../lib/supabaseAdmin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Botões "Ligar" / "WhatsApp" / "Marcar como atendido" da ficha (sem login; link assinado por pessoa).
 * Rodízio: a ficha vai para uma pessoa, que recebe a próxima ao confirmar. Fichas antigas (vários e-mails): o primeiro fica com
 * a clínica e cada um dos outros recebe uma diferente.
 * GET só mostra a tela — leitores de e-mail abrem links sozinhos. A reserva só acontece no POST.
 */
const Params = z.object({ id: z.string().uuid(), c: z.enum(CHANNELS), s: z.string().regex(/^[0-9a-f]{40}$/) })
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Undercut — ${title}</title>
<style>body{margin:0;background:#0B0B0C;color:#F2F2F2;font:15px Arial,Helvetica,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{max-width:420px;width:100%;background:#151517;border:1px solid #2A2A2E;border-radius:8px;padding:24px;text-align:center;box-sizing:border-box}
h1{font-size:18px;margin:12px 0 8px}p{color:#A1A1AA;line-height:1.5;margin:0 0 16px}b{color:#F2F2F2}
button,a.b{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;background:#D7141F;color:#fff;border:0;border-radius:6px;font:700 15px Arial,Helvetica,sans-serif;padding:13px 22px;cursor:pointer;text-decoration:none}
.g{background:#16A34A!important}</style></head>
<body><div class="c"><img src="/brand/icon128.png" width="40" height="40" alt="Undercut">${body}</div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...NO_STORE } },
  )

const LABEL: Record<Channel, string> = { ligar: '📞 Ligar para esta clínica', whatsapp: '💬 Abrir no WhatsApp', atendido: '✅ Marcar como atendido' }

async function load(req: Request, rawId: string) {
  const sp = new URL(req.url).searchParams
  const p = Params.safeParse({ id: rawId, c: sp.get('c'), s: sp.get('s') })
  if (!p.success) return null
  const db = createAdminClient()
  const { data } = await db
    .from('prospect_leads')
    .select('id, workspace_id, name, phone, category, city, uf, address, website, status, qualification')
    .eq('id', p.data.id)
    .maybeSingle()
  if (!data) return null
  const q = (data.qualification ?? {}) as Record<string, unknown>
  const me = contactOwner(data.id, recipientsOf(q), p.data.c, p.data.s)
  return me ? { db, lead: data as LeadRow & { workspace_id: string }, q, me, channel: p.data.c } : null
}

const invalid = () => page('Link inválido', '<h1>Link inválido</h1><p>Abra a ficha mais recente no seu e-mail.</p>', 403)
const taken = (name: string, by: unknown) =>
  page(
    'Já em contato',
    `<h1>${esc(name)}</h1><p>${typeof by === 'string' && by ? `<b>${esc(by)}</b> já entrou em contato com esta clínica.` : 'Esta clínica não está mais disponível.'}</p><p>Veja no seu e-mail se já chegou outra ficha.</p>`,
    409,
  )

/** Tela de quem ficou com a clínica: telefone e os dois jeitos de falar. */
function mine(lead: LeadRow, channel: Channel) {
  const b = briefFromLead(lead)
  const auto = channel === 'ligar' ? `<script>location.href=${JSON.stringify(callUrl(b))}</script>` : ''
  return page(
    'Esta clínica é sua',
    `<h1>${esc(lead.name)}</h1><p>Esta clínica é sua. A próxima chega no seu e-mail em instantes, se ainda houver envio hoje.</p><p><b>${esc(fmtPhoneBr(lead.phone))}</b></p>
<a class="b" href="${esc(callUrl(b))}">📞 Ligar</a><a class="b g" href="${esc(whatsappUrl(b))}">💬 WhatsApp</a>${auto}`,
  )
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const c = await load(req, params.id)
  if (!c) return invalid()
  if (c.q.contato_por === c.me) return mine(c.lead, 'atendido')
  if (c.lead.status !== 'na_fila') return taken(c.lead.name, c.q.contato_por)
  return page(
    'Entrar em contato',
    `<h1>${esc(c.lead.name)}</h1><p>Ao confirmar, o contato fica registrado no seu e-mail.</p><form method="post"><button class="${c.channel === 'whatsapp' ? 'g' : ''}" type="submit">${LABEL[c.channel]}</button></form>`,
  )
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const c = await load(req, params.id)
  if (!c) return invalid()
  const { db, lead, q, me, channel } = c
  if (q.contato_por !== me) {
    const now = new Date().toISOString()
    // Reserva atômica: só o primeiro muda na_fila → contatado.
    const { data: won } = await db
      .from('prospect_leads')
      .update({ status: 'contatado', last_contacted_at: now, qualification: { ...q, contato_por: me, contato_canal: channel, contato_at: now, atendido_at: now } })
      .eq('workspace_id', lead.workspace_id)
      .eq('id', lead.id)
      .eq('status', 'na_fila')
      .select('id')
    if (!won?.length) {
      const again = await load(req, params.id)
      if (again?.q.contato_por !== me) return taken(lead.name, again?.q.contato_por)
    } else {
      await audit({ workspaceId: lead.workspace_id, actorType: 'system', actorId: null, action: 'lead.contato', entityType: 'prospect_lead', entityId: lead.id, metadata: { via: 'email', channel } })
      // Reposição na hora, sem atrasar a abertura do telefone/WhatsApp.
      const others = recipientsOf(q).filter((e) => e !== me)
      waitUntil(
        (async () => {
          for (const e of others.length ? others : [me]) await leadsTick(db, lead.workspace_id, { to: [e] })
        })().catch((e) => {
          console.error('[leads/contato] falha ao enviar a próxima ficha', e instanceof Error ? e.message : 'erro')
        }),
      )
    }
  }
  if (channel === 'whatsapp') return new Response(null, { status: 303, headers: { Location: whatsappUrl(briefFromLead(lead)), ...NO_STORE } })
  return mine(lead, channel)
}
