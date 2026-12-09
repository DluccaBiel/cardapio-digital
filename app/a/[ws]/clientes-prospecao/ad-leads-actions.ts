'use server'

import { waitUntil } from '@vercel/functions'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { audit } from '../../../../lib/audit'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { STAGE_EVENT } from '../../../../lib/leads/meta-crm'
import { pushLeadToMeta } from '../../../../lib/leads/meta-crm-run'
import { createServerClient } from '../../../../lib/supabaseServer'

const STATUS = ['novo', 'em_contato', 'reuniao', 'cliente', 'descartado'] as const

/** Muda o status de um lead dos anúncios (dono, coordenador ou editor — RLS confere de novo). */
export async function setAdLeadStatusAction(ws: string, leadId: string, status: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { ok: false, error: 'Workspace não encontrado.' }
  if (!['owner', 'coordenador', 'editor'].includes(workspace.role)) return { ok: false, error: 'Sem permissão para alterar leads.' }
  const id = z.string().uuid().safeParse(leadId)
  const st = z.enum(STATUS).safeParse(status)
  if (!id.success || !st.success) return { ok: false, error: 'Pedido inválido.' }
  const db = createServerClient()
  const { data: u } = await db.auth.getUser()
  if (!u.user) return { ok: false, error: 'Sessão expirada. Entre de novo.' }
  const patch: Record<string, unknown> = { status: st.data }
  if (st.data === 'em_contato') Object.assign(patch, { contacted_at: new Date().toISOString(), contacted_by: u.user.id })
  const { data, error } = await db.from('ad_leads').update(patch).eq('workspace_id', workspace.id).eq('id', id.data).select('id')
  if (error || !data?.length) return { ok: false, error: 'Não consegui atualizar o lead.' }
  await audit({ workspaceId: workspace.id, actorType: 'user', actorId: u.user.id, action: 'ad_lead.status', entityType: 'ad_lead', entityId: id.data, metadata: { status: st.data } })
  // CRM → Meta: a etapa nova vira evento no conjunto de dados (se META_CAPI_* estiver configurado).
  const ev = STAGE_EVENT[st.data]
  if (ev && st.data !== 'novo') waitUntil(pushLeadToMeta(workspace.id, id.data, [ev]).catch(() => undefined))
  revalidatePath(`/a/${ws}/clientes-prospecao`)
  return { ok: true }
}
