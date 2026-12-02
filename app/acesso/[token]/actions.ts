'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { audit } from '../../../lib/audit'
import { hashInviteToken, isInviteToken } from '../../../lib/invites'
import { createAdminClient } from '../../../lib/supabaseAdmin'
import { createServerClient } from '../../../lib/supabaseServer'

export type AccessState = { error: string | null }

const password = z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres.').max(72, 'A senha pode ter no máximo 72 caracteres.')
const GONE = 'Este link não vale mais (já usado, cancelado ou vencido). Peça um novo ao responsável.'

/** Link de uso único: cria e-mail + senha (primeira vez) ou só troca a senha (quem já tem acesso). */
export async function acceptAccessAction(token: string, _prev: AccessState, form: FormData): Promise<AccessState> {
  if (!isInviteToken(token)) return { error: 'Link inválido.' }
  const pw = password.safeParse(form.get('password'))
  if (!pw.success) return { error: pw.error.issues[0]!.message }
  if (form.get('confirm') !== pw.data) return { error: 'As senhas não conferem.' }

  const admin = createAdminClient()
  const hash = hashInviteToken(token)
  const now = new Date().toISOString()
  const { data: found } = await admin.from('workspace_accesses').select('id, user_id').eq('token_hash', hash).is('blocked_at', null).gt('token_expires_at', now).maybeSingle()
  if (!found) return { error: GONE }

  const mail = found.user_id ? null : z.string().trim().email('E-mail inválido.').max(160).safeParse(form.get('email'))
  if (mail && !mail.success) return { error: 'E-mail inválido.' }

  // Consome o link de forma atômica (uso único); devolve se algo falhar.
  const { data: rows } = await admin
    .from('workspace_accesses')
    .update({ token_hash: null })
    .eq('token_hash', hash)
    .is('blocked_at', null)
    .gt('token_expires_at', now)
    .select('id, user_id, workspace_id, parent_workspace_id, can_edit, created_by, workspaces!workspace_accesses_workspace_id_fkey ( slug )')
  const access = rows?.[0]
  if (!access) return { error: GONE }
  const giveBack = () => admin.from('workspace_accesses').update({ token_hash: hash }).eq('id', access.id).is('token_hash', null)
  const w = Array.isArray(access.workspaces) ? access.workspaces[0] : access.workspaces
  const slug = (w as { slug?: string } | null)?.slug ?? ''

  let email = ''
  if (access.user_id) {
    const { data, error } = await admin.auth.admin.updateUserById(access.user_id, { password: pw.data })
    if (error || !data.user) {
      await giveBack()
      return { error: 'Não consegui trocar a senha. Tente de novo.' }
    }
    email = data.user.email ?? ''
  } else {
    email = (mail!.data as string).toLowerCase()
    const { data: created, error } = await admin.auth.admin.createUser({ email, password: pw.data, email_confirm: true })
    if (error || !created?.user) {
      await giveBack()
      return { error: /already|registered|exists/i.test(error?.message ?? '') ? 'Este e-mail já tem conta no Undercut. Use outro e-mail.' : 'Não consegui criar sua conta. Tente de novo.' }
    }
    const userId = created.user.id
    const { error: memErr } = await admin
      .from('members')
      .insert({ workspace_id: access.workspace_id, user_id: userId, role: access.can_edit ? 'coordenador' : 'visualizador', invited_by: access.created_by })
    const { error: linkErr } = memErr ? { error: memErr } : await admin.from('workspace_accesses').update({ user_id: userId }).eq('id', access.id)
    if (linkErr) {
      await admin.auth.admin.deleteUser(userId)
      await giveBack()
      return { error: 'Não consegui liberar seu acesso. Tente de novo.' }
    }
  }
  await audit({
    workspaceId: access.parent_workspace_id,
    actorType: 'system',
    actorId: null,
    action: access.user_id ? 'access.password_changed' : 'access.accept',
    entityType: 'workspace_access',
    entityId: access.id,
  })
  const { error: signErr } = await createServerClient().auth.signInWithPassword({ email, password: pw.data })
  redirect(signErr || !slug ? '/login' : `/a/${slug}/visao-geral`)
}
