import { z } from 'zod'
import { audit } from '@/lib/audit'
import { cronAuthorized } from '@/lib/cron/auth'
import { DENTAL_CATEGORY } from '@/lib/leads/queue'
import { createAdminClient } from '@/lib/supabaseAdmin'

export const dynamic = 'force-dynamic'

/**
 * POST /api/leads/import?ws=<slug> — recebe clínicas da base aberta da Receita (scripts/importar-receita.mjs,
 * no seu PC) e grava em prospect_leads como "Na base". Autorização: CRON_TICK_SECRET/CRON_SECRET (só quem
 * roda o script do PC tem). Telefone repetido é ignorado (a mesma clínica nunca entra duas vezes).
 */
const Lead = z.object({
  cnpj: z.string().regex(/^\d{14}$/),
  name: z.string().trim().min(1).max(200),
  phone: z.string().regex(/^55\d{10,11}$/),
  city: z.string().trim().max(80).nullable(),
  uf: z.string().regex(/^[A-Z]{2}$/).nullable(),
  address: z.string().trim().max(200).nullable(),
  email: z.string().trim().max(200).nullable(),
  partners: z.array(z.string().trim().max(120)).max(5),
  openedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  capital: z.number().nonnegative().nullable(),
  size: z.string().max(40).nullable(),
})
const Body = z.object({ leads: z.array(Lead).min(1).max(500) })

export async function POST(req: Request) {
  if (!cronAuthorized(req)) return new Response('unauthorized', { status: 401 })
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return Response.json({ ok: false, error: 'Lote inválido.' }, { status: 400 })

  const db = createAdminClient()
  const slug = new URL(req.url).searchParams.get('ws')
  const q = db.from('workspaces').select('id, slug').is('deleted_at', null)
  const { data: wss } = slug ? await q.eq('slug', slug) : await q.limit(2)
  if (!wss || wss.length !== 1) return Response.json({ ok: false, error: slug ? 'Workspace não encontrado.' : 'Informe ?ws=<slug> (há mais de um workspace).' }, { status: 400 })
  const ws = wss[0]!.id as string

  const rows = parsed.data.leads.map((l) => ({
    workspace_id: ws,
    source: 'manual',
    external_id: `receita:${l.cnpj}`,
    name: l.name,
    phone: l.phone,
    niche: 'health',
    category: DENTAL_CATEGORY,
    city: l.city,
    uf: l.uf,
    address: l.address,
    status: 'novo',
    qualification: {
      radar: true,
      sources: ['Receita Federal'],
      cnpj: l.cnpj,
      partners: l.partners,
      openedAt: l.openedAt,
      capital: l.capital,
      size: l.size,
      ...(l.email ? { email: l.email } : {}),
    },
  }))
  const { data, error } = await db.from('prospect_leads').upsert(rows, { onConflict: 'workspace_id,phone', ignoreDuplicates: true }).select('id')
  if (error) return Response.json({ ok: false, error: 'Falha ao gravar.' }, { status: 500 })
  await audit({ workspaceId: ws, actorType: 'system', actorId: null, action: 'radar.import', entityType: 'workspace', entityId: ws, metadata: { recebidos: rows.length, novos: data?.length ?? 0, fonte: 'receita' } })
  return Response.json({ ok: true, received: rows.length, created: data?.length ?? 0 })
}
