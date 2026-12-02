import { notFound, redirect } from 'next/navigation'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { createServerClient } from '../../../../lib/supabaseServer'
import { createAdminClient } from '../../../../lib/supabaseAdmin'
import { shortUrlFor } from '../../../../lib/shortlink'
import { SettingsScreen, type SettingsClient, type SettingsInvite, type SettingsMember } from '../../../../components/hub/settings/SettingsScreen'
import { managedAccess } from '../../../../lib/access'
import type { SettingsAccess } from '../../../../components/hub/settings/AccessPanel'
import { inviteState } from '../../../../lib/invites'
import { metaAppConfig } from '../../../../lib/meta/api'
import { tokenCryptoReady } from '../../../../lib/meta/crypto'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
export const metadata = { title: 'Undercut — Configurações' }

/**
 * ADM do workspace (owner/suporte=coordenador).
 *
 * Aqui vive a visão de gestão: quais clientes existem, quais extensões estão
 * conectadas, quem tem acesso e o checklist de segurança. O e-mail dos membros
 * vem do Supabase Auth (service role) — nunca do navegador — e é mascarado
 * quando o papel não permite administrar a equipe.
 */
export default async function ConfiguracoesPage({ params, searchParams }: { params: { ws: string }; searchParams: { tab?: string; meta?: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace) notFound()

  const isOwner = workspace.role === 'owner'
  const isSupport = workspace.role === 'coordenador'
  if (!isOwner && !isSupport) redirect(`/a/${params.ws}/extensoes`)

  const db = createServerClient()
  const clientColumns = 'id, name, status, email, monthly_fee, created_at, ifood_merchant_id, cardapioweb_store_id, anotaai_store_id'
  const [{ data: memberRows }, clientResult, { data: extensions }, { data: installs }, { data: keys }] = await Promise.all([
    db.from('members').select('id, user_id, role, created_at').eq('workspace_id', workspace.id).order('created_at'),
    db
      .from('clients')
      .select(clientColumns)
      .eq('workspace_id', workspace.id)
      .is('archived_at', null)
      .order('name'),
    db.from('extensions').select('id, slug, name, description, homepage_url').order('name'),
    db.from('extension_installs').select('extension_id, version, status, last_seen_at, api_keys ( revoked_at, expires_at )').eq('workspace_id', workspace.id),
    db.from('api_keys').select('id, revoked_at, expires_at').eq('workspace_id', workspace.id),
  ])

  // Banco sem 0006/0008 (colunas de canal): cai para as colunas básicas.
  let clients = clientResult.data
  if (clientResult.error) {
    const fallback = await db
      .from('clients')
      .select('id, name, status, email, monthly_fee, created_at')
      .eq('workspace_id', workspace.id)
      .is('archived_at', null)
      .order('name')
    clients = fallback.data as typeof clients
  }

  // E-mails da equipe: só o owner precisa do detalhe; o suporte vê os papéis.
  const emails = new Map<string, string | null>()
  const lastSignIn = new Map<string, string | null>()
  if (isOwner) {
    try {
      const admin = createAdminClient()
      const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      for (const user of listed?.users ?? []) {
        emails.set(user.id, user.email ?? null)
        lastSignIn.set(user.id, user.last_sign_in_at ?? null)
      }
    } catch {
      // Sem service role configurado a tela continua (mostra o id curto).
    }
  }

  const members: SettingsMember[] = (memberRows ?? []).map((m) => ({
    id: m.id,
    user_id: m.user_id,
    role: m.role,
    created_at: m.created_at,
    email: emails.get(m.user_id) ?? null,
    last_sign_in_at: lastSignIn.get(m.user_id) ?? null,
  }))

  // Links de acesso do colaborador (só o owner vê; o valor do link nunca é guardado, só o hash).
  let invites: SettingsInvite[] = []
  if (isOwner) {
    const { data: inviteRows } = await db
      .from('member_invites')
      .select('id, label, created_at, expires_at, used_at, revoked_at, used_by')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(30)
    invites = (inviteRows ?? []).map((i) => ({
      id: i.id,
      label: i.label ?? '',
      created_at: i.created_at,
      expires_at: i.expires_at,
      state: inviteState(i),
      used_email: i.used_by ? (emails.get(i.used_by) ?? null) : null,
    }))
  }

  // Acessos com workspace próprio: só o ADM (owner de um workspace comum). A tabela só abre com service role.
  const managed = Boolean(await managedAccess(workspace.id))
  let accesses: SettingsAccess[] | null = null
  if (isOwner && !managed) {
    const admin = createAdminClient()
    const { data: rows } = await admin
      .from('workspace_accesses')
      .select('id, label, workspace_id, can_edit, menus, token_hash, token_expires_at, user_id, blocked_at, workspaces!workspace_accesses_workspace_id_fkey ( slug )')
      .eq('parent_workspace_id', workspace.id)
      .order('created_at', { ascending: false })
    const ids = (rows ?? []).map((r) => r.workspace_id as string)
    const { data: shares } = ids.length
      ? await admin.from('client_shares').select('workspace_id, source_client_id').eq('source_workspace_id', workspace.id).in('workspace_id', ids)
      : { data: [] as { workspace_id: string; source_client_id: string }[] }
    // Uma consulta por pessoa: não depende da lista geral de usuários (que pode falhar ou vir cortada).
    const people = new Map<string, { email: string | null; last: string | null }>()
    await Promise.all(
      (rows ?? []).filter((r) => r.user_id).map(async (r) => {
        const { data } = await admin.auth.admin.getUserById(r.user_id as string)
        if (data.user) people.set(r.user_id as string, { email: data.user.email ?? null, last: data.user.last_sign_in_at ?? null })
      }),
    )
    accesses = (rows ?? []).map((r) => {
      const w = Array.isArray(r.workspaces) ? r.workspaces[0] : r.workspaces
      const pending = Boolean(r.token_hash && r.token_expires_at && new Date(r.token_expires_at).getTime() > Date.now())
      return {
        id: r.id,
        label: r.label,
        slug: (w as { slug?: string } | null)?.slug ?? '',
        canEdit: r.can_edit,
        menus: r.menus,
        clients: (shares ?? []).filter((s) => s.workspace_id === r.workspace_id).map((s) => s.source_client_id),
        email: r.user_id ? (people.get(r.user_id)?.email ?? null) : null,
        lastSignIn: r.user_id ? (people.get(r.user_id)?.last ?? null) : null,
        state: r.blocked_at ? 'blocked' : r.user_id ? 'active' : pending ? 'pending' : 'expired',
      }
    })
  }

  const now = Date.now()
  const activeKeys = (keys ?? []).filter(
    (k) => !k.revoked_at && !(k.expires_at && new Date(k.expires_at).getTime() < now),
  ).length

  // Integrações (Meta): conexões sem token + portfólios. Sem a migration, a aba avisa.
  const [connResult, { data: businessRows }] = await Promise.all([
    db.from('meta_connections').select('id, fb_user_name, status, token_expires_at, scopes, created_at').eq('workspace_id', workspace.id).order('created_at'),
    db
      .from('meta_businesses')
      .select('id, connection_id, business_id, name, enabled, last_synced_at, accounts_count, sync_error')
      .eq('workspace_id', workspace.id)
      .order('name'),
  ])

  return (
    <SettingsScreen
      initialTab={typeof searchParams.tab === 'string' ? searchParams.tab : undefined}
      integrations={{
        appConfigured: metaAppConfig() !== null && tokenCryptoReady(),
        schemaReady: !connResult.error,
        connections: (connResult.data ?? []) as never,
        businesses: (businessRows ?? []) as never,
        status: typeof searchParams.meta === 'string' ? searchParams.meta.slice(0, 40) : null,
      }}
      ws={workspace.slug}
      workspaceName={workspace.name}
      workspaceSlug={workspace.slug}
      plan={workspace.plan}
      role={workspace.role}
      canManage={isOwner || isSupport}
      shortUrl={shortUrlFor(workspace.slug)}
      accesses={accesses}
      managed={managed}
      members={members}
      invites={invites}
      clients={(clients ?? []) as SettingsClient[]}
      extensions={((extensions ?? []) as { id: string; slug: string; name: string; description: string | null; homepage_url: string | null }[]).map((e) => ({
        id: e.id,
        slug: e.slug,
        name: e.name,
        description: e.description,
        homepage_url: e.homepage_url,
      }))}
      installs={(installs ?? []) as never}
      activeKeys={activeKeys}
    />
  )
}
