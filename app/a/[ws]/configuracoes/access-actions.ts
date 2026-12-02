'use server'

import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { brand } from '@undercut/brand'
import { managedAccess } from '../../../../lib/access'
import { isAccessMenu } from '../../../../lib/access-menus'
import { setSharedClients } from '../../../../lib/accesses'
import { audit } from '../../../../lib/audit'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { hashInviteToken, INVITE_TTL_DAYS, newInviteToken } from '../../../../lib/invites'
import { toWorkspaceSlug } from '../../../../lib/slug'
import { createAdminClient } from '../../../../lib/supabaseAdmin'
import { createServerClient } from '../../../../lib/supabaseServer'

/** Acessos: SOMENTE o ADM (owner de um workspace comum) cria, altera, bloqueia e troca senha. */
type Fail = { ok: false; error: string }

async function admCtx(ws: string) {
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { error: 'Workspace não encontrado.' } as const
  if (workspace.role !== 'owner') return { error: 'Somente o ADM cria e altera acessos.' } as const
  if (await managedAccess(workspace.id)) return { error: 'Crie acessos pelo workspace principal.' } as const
  const { data } = await createServerClient().auth.getUser()
  if (!data.user) return { error: 'Sessão expirada. Entre de novo.' } as const
  return { workspace, userId: data.user.id, admin: createAdminClient() } as const
}

async function accessCtx(ws: string, accessId: string) {
  const c = await admCtx(ws)
  if ('error' in c) return c
  if (!z.string().uuid().safeParse(accessId).success) return { error: 'Acesso inválido.' } as const
  const { data: access } = await c.admin.from('workspace_accesses').select('*').eq('parent_workspace_id', c.workspace.id).eq('id', accessId).maybeSingle()
  if (!access) return { error: 'Acesso não encontrado.' } as const
  return { ...c, access } as const
}

const link = (token: string) => `${(process.env.NEXT_PUBLIC_APP_URL || brand.baseUrl).replace(/\/+$/, '')}/acesso/${token}`
const expiry = () => new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString()
const roleOf = (canEdit: boolean) => (canEdit ? 'coordenador' : 'visualizador')

const schema = z.object({
  label: z.string().trim().min(2, 'Dê um nome ao acesso.').max(80),
  canEdit: z.boolean(),
  menus: z.array(z.string().max(40)).max(20).transform((l) => Array.from(new Set(['visao-geral', ...l.filter(isAccessMenu)]))),
  clients: z.array(z.string().uuid()).max(200),
})

export async function createAccessAction(ws: string, input: unknown): Promise<{ ok: true; link: string; warning?: string } | Fail> {
  const c = await admCtx(ws)
  if ('error' in c) return { ok: false, error: c.error! }
  const p = schema.safeParse(input)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Dados inválidos.' }

  const slug = `${toWorkspaceSlug(p.data.label).slice(0, 48) || 'acesso'}-${randomBytes(3).toString('hex')}`
  const { data: child, error: wsErr } = await c.admin.from('workspaces').insert({ name: p.data.label, slug, plan: 'free' }).select('id').single()
  if (wsErr || !child) return { ok: false, error: 'Não consegui criar o workspace.' }
  const undo = () => c.admin.from('workspaces').delete().eq('id', child.id)

  const token = newInviteToken()
  const { data: access, error } = await c.admin
    .from('workspace_accesses')
    .insert({
      parent_workspace_id: c.workspace.id,
      workspace_id: child.id,
      label: p.data.label,
      can_edit: p.data.canEdit,
      menus: p.data.menus,
      token_hash: hashInviteToken(token),
      token_expires_at: expiry(),
      created_by: c.userId,
    })
    .select('id')
    .single()
  if (error || !access) {
    await undo()
    return { ok: false, error: 'Não consegui criar o acesso (atualização do banco pendente?).' }
  }
  const { error: memErr } = await c.admin.from('members').insert({ workspace_id: child.id, user_id: c.userId, role: 'owner' })
  if (memErr) {
    await undo()
    return { ok: false, error: 'Não consegui preparar o workspace.' }
  }
  const warning = await setSharedClients(c.admin, c.workspace.id, child.id, p.data.clients)
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'access.create', entityType: 'workspace_access', entityId: access.id, metadata: { canEdit: p.data.canEdit, menus: p.data.menus, clients: p.data.clients.length } })
  revalidatePath(`/a/${ws}/configuracoes`)
  return { ok: true, link: link(token), ...(warning ? { warning } : {}) }
}

export async function updateAccessAction(ws: string, accessId: string, input: unknown): Promise<{ ok: true } | Fail> {
  const c = await accessCtx(ws, accessId)
  if ('error' in c) return { ok: false, error: c.error! }
  const p = schema.safeParse(input)
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? 'Dados inválidos.' }
  if (c.access.user_id) {
    const { error } = await c.admin.from('members').update({ role: roleOf(p.data.canEdit) }).eq('workspace_id', c.access.workspace_id).eq('user_id', c.access.user_id)
    if (error) return { ok: false, error: 'Não consegui alterar a permissão.' }
  }
  const { error } = await c.admin.from('workspace_accesses').update({ label: p.data.label, can_edit: p.data.canEdit, menus: p.data.menus }).eq('id', c.access.id)
  if (error) return { ok: false, error: 'Não consegui salvar.' }
  const problem = await setSharedClients(c.admin, c.workspace.id, c.access.workspace_id, p.data.clients)
  if (problem) return { ok: false, error: problem }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'access.update', entityType: 'workspace_access', entityId: c.access.id, metadata: { canEdit: p.data.canEdit, menus: p.data.menus, clients: p.data.clients.length } })
  revalidatePath(`/a/${ws}/configuracoes`)
  return { ok: true }
}

/** Bloquear tira a pessoa do workspace na hora (a RLS deixa de mostrar tudo) e invalida links pendentes. */
export async function setAccessBlockedAction(ws: string, accessId: string, blocked: boolean): Promise<{ ok: true } | Fail> {
  const c = await accessCtx(ws, accessId)
  if ('error' in c) return { ok: false, error: c.error! }
  if (c.access.user_id) {
    const q = blocked
      ? c.admin.from('members').delete().eq('workspace_id', c.access.workspace_id).eq('user_id', c.access.user_id)
      : c.admin.from('members').upsert({ workspace_id: c.access.workspace_id, user_id: c.access.user_id, role: roleOf(c.access.can_edit), invited_by: c.userId }, { onConflict: 'workspace_id,user_id' })
    const { error } = await q
    if (error) return { ok: false, error: 'Não consegui mudar o acesso.' }
  }
  const { error } = await c.admin
    .from('workspace_accesses')
    .update(blocked ? { blocked_at: new Date().toISOString(), token_hash: null, token_expires_at: null } : { blocked_at: null })
    .eq('id', c.access.id)
  if (error) return { ok: false, error: 'Não consegui mudar o acesso.' }
  // Chaves de extensão criadas no workspace da pessoa também param de valer.
  if (blocked) {
    const { error: keyErr } = await c.admin.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('workspace_id', c.access.workspace_id).is('revoked_at', null)
    if (keyErr) return { ok: false, error: 'Acesso bloqueado, mas não consegui cancelar as chaves das extensões. Tente de novo.' }
  }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: blocked ? 'access.block' : 'access.unblock', entityType: 'workspace_access', entityId: c.access.id })
  revalidatePath(`/a/${ws}/configuracoes`)
  return { ok: true }
}

/** Link novo: cria o acesso (se a pessoa ainda não entrou) ou troca a senha. O link anterior deixa de valer. */
export async function newAccessLinkAction(ws: string, accessId: string): Promise<{ ok: true; link: string } | Fail> {
  const c = await accessCtx(ws, accessId)
  if ('error' in c) return { ok: false, error: c.error! }
  if (c.access.blocked_at) return { ok: false, error: 'Desbloqueie o acesso antes.' }
  const token = newInviteToken()
  const { error } = await c.admin.from('workspace_accesses').update({ token_hash: hashInviteToken(token), token_expires_at: expiry() }).eq('id', c.access.id)
  if (error) return { ok: false, error: 'Não consegui gerar o link.' }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'access.link', entityType: 'workspace_access', entityId: c.access.id })
  return { ok: true, link: link(token) }
}

/** Senha nova aleatória, devolvida UMA vez para o ADM copiar. Nunca é gravada em claro nem vai para log. */
export async function newAccessPasswordAction(ws: string, accessId: string): Promise<{ ok: true; password: string } | Fail> {
  const c = await accessCtx(ws, accessId)
  if ('error' in c) return { ok: false, error: c.error! }
  if (!c.access.user_id) return { ok: false, error: 'A pessoa ainda não criou o acesso. Envie o link.' }
  const password = `Uc-${randomBytes(9).toString('base64url')}7`
  const { error } = await c.admin.auth.admin.updateUserById(c.access.user_id, { password })
  if (error) return { ok: false, error: 'Não consegui trocar a senha.' }
  await audit({ workspaceId: c.workspace.id, actorType: 'user', actorId: c.userId, action: 'access.password_reset', entityType: 'workspace_access', entityId: c.access.id })
  return { ok: true, password }
}
