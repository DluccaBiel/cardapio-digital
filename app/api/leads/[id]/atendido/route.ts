import { z } from 'zod'
import { audit } from '@/lib/audit'
import { attendedSigOk } from '@/lib/leads/queue'
import { createAdminClient } from '@/lib/supabaseAdmin'

export const dynamic = 'force-dynamic'

/**
 * "Marcar como atendido" direto da ficha do e-mail (sem login): o link leva um HMAC do id do lead
 * (chave LEADS_MAIL_TOKEN, só servidor). GET só mostra a confirmação — leitores de e-mail abrem links
 * sozinhos para checar segurança; a marcação só acontece no POST (botão).
 */
const Id = z.string().uuid()
const Sig = z.string().regex(/^[0-9a-f]{40}$/)

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Undercut — ${title}</title>
<style>body{margin:0;background:#0B0B0C;color:#F2F2F2;font:15px Arial,Helvetica,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{max-width:420px;width:100%;background:#151517;border:1px solid #2A2A2E;border-radius:8px;padding:24px;text-align:center}
h1{font-size:18px;margin:12px 0 8px}p{color:#A1A1AA;line-height:1.5;margin:0 0 16px}
button{background:#D7141F;color:#fff;border:0;border-radius:6px;font:700 15px Arial,Helvetica,sans-serif;padding:12px 22px;cursor:pointer}</style></head>
<body><div class="c"><img src="/brand/icon128.png" width="40" height="40" alt="Undercut">${body}</div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } },
  )

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

async function load(id: string) {
  const db = createAdminClient()
  const { data } = await db.from('prospect_leads').select('id, workspace_id, name, status, qualification').eq('id', id).maybeSingle()
  return { db, lead: data }
}

function check(params: { id: string }, req: Request) {
  const id = Id.safeParse(params.id)
  const sig = Sig.safeParse(new URL(req.url).searchParams.get('s'))
  return id.success && sig.success && attendedSigOk(id.data, sig.data) ? id.data : null
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const id = check(params, req)
  if (!id) return page('Link inválido', '<h1>Link inválido</h1><p>Abra a ficha mais recente no seu e-mail.</p>', 403)
  const { lead } = await load(id)
  if (!lead) return page('Lead não encontrado', '<h1>Lead não encontrado</h1>', 404)
  if (lead.status === 'contatado') return page('Já atendido', `<h1>${esc(lead.name)}</h1><p>Já está marcado como atendido.</p>`)
  return page(
    'Marcar como atendido',
    `<h1>${esc(lead.name)}</h1><p>Confirma que você já entrou em contato? Ele sai da fila e não volta.</p><form method="post"><button type="submit">✅ Marcar como atendido</button></form>`,
  )
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const id = check(params, req)
  if (!id) return page('Link inválido', '<h1>Link inválido</h1>', 403)
  const { db, lead } = await load(id)
  if (!lead) return page('Lead não encontrado', '<h1>Lead não encontrado</h1>', 404)
  const now = new Date().toISOString()
  await db
    .from('prospect_leads')
    .update({ status: 'contatado', last_contacted_at: now, qualification: { ...((lead.qualification ?? {}) as object), atendido_at: now } })
    .eq('workspace_id', lead.workspace_id)
    .eq('id', id)
  await audit({ workspaceId: lead.workspace_id, actorType: 'system', actorId: null, action: 'lead.atendido', entityType: 'prospect_lead', entityId: id, metadata: { via: 'email' } })
  return page('Atendido', `<h1>${esc(lead.name)}</h1><p>Marcado como atendido. Ele aparece assim no Undercut → Prospecção.</p>`)
}
