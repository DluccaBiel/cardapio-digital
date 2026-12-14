import { notFound } from 'next/navigation'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { createServerClient } from '../../../../lib/supabaseServer'
import { metaConfig } from '../../../../lib/meta/graph'
import { managedAccess } from '../../../../lib/access'
import { fundingLabel } from '../../../../lib/db/overview'
import type { MockAdAccount } from '../../../../lib/mock'
import { AccountsScreen } from '../../../../components/hub/accounts/AccountsScreen'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Undercut — Contas de anúncio' }

const STATUS: Record<string, MockAdAccount['status']> = { active: 'Ativa', disabled: 'Desativada', error: 'Pendente', unknown: 'Pendente' }

/** Contas reais (ad_accounts, sincronizadas da Meta). RLS: membros leem; owner/coordenador escrevem. */
export default async function ContasPage({ params }: { params: { ws: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace) notFound()

  const db = createServerClient()
  const baseCols = 'id, external_account_id, name, status, account_type, balance, spend_month, timezone, is_watched, client_id, owner_business_name, last_synced_at, sync_error, created_at, clients ( name )'
  const accountsQuery = (cols: string) => db.from('ad_accounts').select(cols).eq('workspace_id', workspace.id).eq('platform', 'meta').order('name')
  const [newest, { data: clients }] = await Promise.all([
    accountsQuery(`${baseCols}, funding_kind, unbilled_amount, funding_override`),
    db.from('clients').select('id, name').eq('workspace_id', workspace.id).is('archived_at', null).order('name'),
  ])
  // Banco sem as migrations mais novas (20261201120000 / 20261119120000): cai para menos colunas.
  const full = newest.error ? await accountsQuery(`${baseCols}, funding_kind, unbilled_amount`) : newest
  const { data, error } = full.error ? await accountsQuery(baseCols) : full

  const accounts: MockAdAccount[] = ((data ?? []) as any[]).map((r) => {
    const client = Array.isArray(r.clients) ? r.clients[0] : r.clients
    return {
      id: r.id,
      externalId: r.external_account_id,
      name: r.name,
      status: STATUS[r.status] ?? 'Pendente',
      type: fundingLabel(r) === 'pix' ? 'Pré-paga' : 'Cartão',
      fundingMeta: fundingLabel({ ...r, funding_override: null }),
      fundingOverride: r.funding_override === 'pix' || r.funding_override === 'card' ? r.funding_override : null,
      balance: Number(r.balance) || 0,
      unbilled: Number(r.unbilled_amount) || 0,
      spendTotal: Number(r.spend_month) || 0,
      syncError: r.sync_error ?? null,
      lastSync: r.last_synced_at ?? r.created_at,
      watched: Boolean(r.is_watched),
      clientId: r.client_id,
      clientName: client?.name ?? null,
      timezone: r.timezone ?? '—',
      starred: false,
      ownerBusinessName: r.owner_business_name ?? null,
    }
  })

  // Configurado = algum portfólio conectado em Integrações, ou o modo legado por env.
  const { count: enabledBusinesses } = await db
    .from('meta_businesses')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspace.id)
    .eq('enabled', true)

  // Acesso "Ver e editar" sem Facebook próprio busca as contas no portfólio do ADM: está configurado.
  const fromParent = (enabledBusinesses ?? 0) === 0 && Boolean((await managedAccess(workspace.id))?.can_edit)

  return (
    <AccountsScreen
      initialAccounts={accounts}
      workspaceName={workspace.name}
      live={{
        ws: workspace.slug,
        canManage: ['owner', 'coordenador'].includes(workspace.role),
        configured: (enabledBusinesses ?? 0) > 0 || fromParent || metaConfig() !== null,
        schemaReady: !error,
        clients: (clients ?? []) as { id: string; name: string }[],
      }}
    />
  )
}
