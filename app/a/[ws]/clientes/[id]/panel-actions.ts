'use server'

import { z } from 'zod'
import { audit } from '../../../../../lib/audit'
import { panelUrl } from '../../../../../lib/client-panel/link'
import { getWorkspaceBySlug } from '../../../../../lib/db/workspaces'
import { createAdminClient } from '../../../../../lib/supabaseAdmin'
import { createServerClient } from '../../../../../lib/supabaseServer'

type Fail = { ok: false; error: string }

async function ctx(ws: string, clientId: string) {
  if (!z.string().uuid().safeParse(clientId).success) return { error: 'Cliente inválido.' } as const
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { error: 'Workspace não encontrado.' } as const
  if (!['owner', 'coordenador'].includes(workspace.role)) return { error: 'Seu acesso não pode criar links para clientes.' } as const
  const db = createServerClient()
  const [{ data: u }, { data: client }] = await Promise.all([
    db.auth.getUser(),
    db.from('clients').select('id').eq('workspace_id', workspace.id).eq('id', clientId).is('archived_at', null).maybeSingle(),
  ])
  if (!u.user || !client) return { error: 'Cliente não encontrado.' } as const
  return { workspace, userId: u.user.id, admin: createAdminClient() } as const
}

/** Link do painel deste cliente (o mesmo até ser cancelado). */
export async function getPanelLinkAction(ws: string, clientId: string): Promise<{ ok: true; url: string } | Fail> {
  const c = await ctx(ws, clientId)
  if ('error' in c) return { ok: false, error: c.error! }
  const find = () => c.admin.from('client_panel_links').select('id').eq('workspace_id', c.workspace.id).eq('client_id', clientId).is('revoked_at', null).maybeSingle()
  let id = (await find()).data?.id as string | undefined
  if (!id) {
    const { data } = await c.admin.from('client_panel_links').insert({ workspace_id: c.workspace.id, client_id: clientId, created_by: c.userId }).select('id').single()
    id = (data?.id ?? (await find()).data?.id) as string | undefined // dois cliques juntos: usa o que ganhou
    if (data) await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'client_panel.create', entityType: 'client', entityId: clientId })
  }
  const url = id ? panelUrl(id) : null
  return url ? { ok: true, url } : { ok: false, error: 'Não consegui criar o link (atualização do banco pendente?).' }
}

export async function revokePanelLinkAction(ws: string, clientId: string): Promise<{ ok: true } | Fail> {
  const c = await ctx(ws, clientId)
  if ('error' in c) return { ok: false, error: c.error! }
  const { error } = await c.admin.from('client_panel_links').update({ revoked_at: new Date().toISOString() }).eq('workspace_id', c.workspace.id).eq('client_id', clientId).is('revoked_at', null)
  if (error) return { ok: false, error: 'Não consegui cancelar o link.' }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'client_panel.revoke', entityType: 'client', entityId: clientId })
  return { ok: true }
}
