'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { audit } from '../../../../lib/audit'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { leadsTick } from '../../../../lib/leads/queue'
import { ensureSdrDefaults } from '../../../../lib/sdr/core'
import { createAdminClient } from '../../../../lib/supabaseAdmin'
import { createServerClient } from '../../../../lib/supabaseServer'

type Fail = { ok: false; error: string }
const MANAGERS = ['owner', 'coordenador']
const OPERATORS = ['owner', 'coordenador', 'editor']

async function ctx(ws: string, roles: string[]) {
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { error: 'Workspace não encontrado.' } as const
  if (!roles.includes(workspace.role)) return { error: 'Sem permissão para alterar o radar de leads.' } as const
  const db = createServerClient()
  const { data: u } = await db.auth.getUser()
  if (!u.user) return { error: 'Sessão expirada. Entre de novo.' } as const
  return { workspace, db, userId: u.user.id, email: u.user.email ?? null } as const
}
const refresh = (ws: string) => revalidatePath(`/a/${ws}/clientes-prospecao`)
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const settingsSchema = z
  .object({
    enabled: z.boolean(),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: hhmm,
    end: hhmm,
    dailyLimit: z.number().int().min(1).max(50),
  })
  .refine((v) => v.end > v.start, { message: 'O fim precisa ser depois do início.' })

export async function saveRadarAction(ws: string, input: unknown): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws, MANAGERS)
  if ('error' in c) return { ok: false, error: c.error! }
  const p = settingsSchema.safeParse(input)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Configuração inválida.' }
  await ensureSdrDefaults(c.db, c.workspace.id)
  const { error } = await c.db
    .from('sdr_settings')
    .update({ radar_enabled: p.data.enabled, radar_days: p.data.days, radar_start: p.data.start, radar_end: p.data.end, radar_daily_limit: p.data.dailyLimit })
    .eq('workspace_id', c.workspace.id)
  if (error) return { ok: false, error: 'Não consegui salvar (a migration do radar já foi aplicada?).' }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'radar.settings', entityType: 'workspace', entityId: c.workspace.id, metadata: { enabled: p.data.enabled, dailyLimit: p.data.dailyLimit } })
  refresh(ws)
  return { ok: true }
}

const STATUS = ['novo', 'contatado', 'respondeu', 'invalido'] as const

export async function setRadarLeadStatusAction(ws: string, leadId: string, status: string): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws, OPERATORS)
  if ('error' in c) return { ok: false, error: c.error! }
  const id = z.string().uuid().safeParse(leadId)
  const st = z.enum(STATUS).safeParse(status)
  if (!id.success || !st.success) return { ok: false, error: 'Pedido inválido.' }
  const { data: lead } = await c.db.from('prospect_leads').select('qualification').eq('workspace_id', c.workspace.id).eq('id', id.data).maybeSingle()
  if (!lead) return { ok: false, error: 'Lead não encontrado.' }
  const now = new Date().toISOString()
  const q = { ...((lead.qualification ?? {}) as Record<string, unknown>) }
  if (st.data === 'contatado') {
    q.atendido_at = now
    if (!q.contato_por) Object.assign(q, { contato_por: c.email, contato_canal: 'painel', contato_at: now })
  }
  // Volta para a fila (nova ficha depois): solta a clínica e invalida os links antigos.
  if (st.data === 'novo') for (const k of ['ficha_at', 'enviada_para', 'contato_por', 'contato_canal', 'contato_at', 'atendido_at']) delete q[k]
  const { error } = await c.db
    .from('prospect_leads')
    .update({ status: st.data, qualification: q, ...(st.data === 'contatado' ? { last_contacted_at: now } : {}) })
    .eq('workspace_id', c.workspace.id)
    .eq('id', id.data)
  if (error) return { ok: false, error: 'Não consegui atualizar o lead.' }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'lead.status', entityType: 'prospect_lead', entityId: id.data, metadata: { status: st.data } })
  refresh(ws)
  return { ok: true }
}

/** "Enviar próxima ficha agora": ignora janela/intervalo (útil para conferir), respeita a fila. */
export async function sendNextFichaAction(ws: string): Promise<{ ok: true; message: string } | Fail> {
  const c = await ctx(ws, MANAGERS)
  if ('error' in c) return { ok: false, error: c.error! }
  const r = await leadsTick(createAdminClient(), c.workspace.id, { force: true })
  refresh(ws)
  if (r.sent) return { ok: true, message: 'Ficha enviada para a equipe.' }
  return { ok: false, error: r.note ?? 'Nada para enviar agora.' }
}
