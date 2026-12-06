import { notFound } from 'next/navigation'
import { PixScreen, type TopupView } from '../../../../components/hub/pix/PixScreen'
import { managedAccess } from '../../../../lib/access'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { ensureDaily, loadPixAccounts, TOPUP_FIELDS, type PixAccount } from '../../../../lib/pix/service'
import { createAdminClient } from '../../../../lib/supabaseAdmin'

export const dynamic = 'force-dynamic'
export const maxDuration = 300 // o envio depois do OK continua em segundo plano (waitUntil)
export const metadata = { title: 'Undercut — Abastecimento PIX' }

export default async function PixPage({ params }: { params: { ws: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace || !['owner', 'coordenador'].includes(workspace.role) || (await managedAccess(workspace.id))) notFound()
  const db = createAdminClient() // papel conferido acima; toda consulta filtra pelo workspace

  let accounts: PixAccount[] = []
  let error: string | null = null
  try {
    accounts = await loadPixAccounts(db, workspace.id)
    await ensureDaily(db, workspace.id, accounts)
  } catch (e) {
    error = e instanceof Error ? e.message : 'Não consegui carregar.'
  }
  const [{ data: open }, { data: history }, { data: cfg }, { data: groups }, { data: targets }, { data: keys }, { data: session }] = await Promise.all([
    db.from('pix_topups').select(TOPUP_FIELDS).eq('workspace_id', workspace.id).in('status', ['aguardando_pix', 'recebido', 'agendado', 'enviando', 'falhou']).order('created_at'),
    db.from('pix_topups').select(TOPUP_FIELDS).eq('workspace_id', workspace.id).in('status', ['enviado', 'cancelado']).order('updated_at', { ascending: false }).limit(60),
    db.from('pix_config').select('message, test_group_jid').eq('workspace_id', workspace.id).maybeSingle(),
    db.from('whatsapp_groups').select('jid, name').eq('workspace_id', workspace.id).order('name').limit(1000),
    db.from('report_targets').select('group_jid').eq('workspace_id', workspace.id).not('group_jid', 'is', null),
    // Extensão PIX ativa = chave pix:escrever usada há pouco (ela consulta a fila a cada minuto).
    db.from('api_keys').select('last_used_at').eq('workspace_id', workspace.id).is('revoked_at', null).contains('scopes', ['pix:escrever']).not('last_used_at', 'is', null).order('last_used_at', { ascending: false }).limit(1),
    db.from('whatsapp_sessions').select('status, worker_seen_at').eq('workspace_id', workspace.id).maybeSingle(),
  ])
  const used = new Set((targets ?? []).map((t) => t.group_jid as string))
  const view = (t: any): TopupView => ({
    id: t.id,
    accountId: t.ad_account_id,
    clientId: t.client_id,
    externalId: String(t.external_account_id).replace(/^act_/, ''),
    accountName: t.account_name,
    clientName: t.client_name,
    groupJid: t.group_jid,
    groupName: t.group_name,
    amount: Number(t.amount),
    origin: t.origin,
    status: t.status,
    codeEnd: t.pix_code ? String(t.pix_code).slice(-8) : null,
    via: t.captured_via,
    expiresAt: t.expires_at,
    sentAt: t.sent_at,
    error: t.error,
    updatedAt: t.updated_at,
    createdAt: t.created_at,
    approvedAt: t.approved_at,
  })
  return (
    <PixScreen
      ws={params.ws}
      error={error}
      accounts={accounts}
      open={(open ?? []).map(view)}
      history={(history ?? []).map(view)}
      config={{ message: cfg?.message ?? '{saudacao} Time, segue nosso abastecimento de PIX 🚀', testGroupJid: cfg?.test_group_jid ?? null }}
      testGroups={(groups ?? []).filter((g) => !used.has(g.jid)).map((g) => ({ jid: g.jid, name: g.name }))}
      live={{
        extensionSeenAt: keys?.[0]?.last_used_at ?? null,
        whatsappOk: session ? session.status === 'ready' : null,
        whatsappCheckedAt: session?.worker_seen_at ?? null,
        aiReady: Boolean(process.env.ANTHROPIC_API_KEY),
      }}
    />
  )
}
