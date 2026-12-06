import { notFound } from 'next/navigation'
import { OnboardScreen, type OnboardAccount, type OnboardLaunch, type OnboardTemplate } from '../../../../components/hub/onboard/OnboardScreen'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { createAdminClient } from '../../../../lib/supabaseAdmin'

export const dynamic = 'force-dynamic'
export const maxDuration = 300 // subir vídeo e criar vários anúncios na Meta pode levar alguns minutos
export const metadata = { title: 'Undercut — Onboard' }

export default async function OnboardPage({ params }: { params: { ws: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace || !['owner', 'coordenador'].includes(workspace.role)) notFound()
  const db = createAdminClient() // papel conferido acima; toda consulta filtra pelo workspace

  const [{ data: accs }, { data: templates, error: tErr }, { data: launches }, { data: conns }] = await Promise.all([
    db.from('ad_accounts').select('id, external_account_id, name, is_watched, client_id, clients ( name, archived_at )').eq('workspace_id', workspace.id).eq('platform', 'meta').limit(2000),
    db.from('campaign_templates').select('id, name, kind, structure, source, created_at').eq('workspace_id', workspace.id).order('created_at', { ascending: false }),
    db.from('campaign_launches').select('id, ad_account_id, name, kind, status, daily_budget, meta_campaign_id, meta_ad_ids, error, created_at, activated_at').eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(40),
    db.from('meta_connections').select('scopes, status').eq('workspace_id', workspace.id),
  ])

  const accounts: OnboardAccount[] = (accs ?? [])
    .map((a: any) => {
      const c = Array.isArray(a.clients) ? a.clients[0] : a.clients
      return { id: a.id, externalId: String(a.external_account_id).replace(/^act_/, ''), name: a.name, clientName: c && !c.archived_at ? c.name : null, watched: Boolean(a.is_watched) }
    })
    .sort((x, y) => Number(y.watched) - Number(x.watched) || (x.clientName ?? x.name).localeCompare(y.clientName ?? y.name, 'pt-BR'))

  const active = (conns ?? []).filter((c) => c.status === 'active')
  // Sem conexão própria (conta emprestada) não dá para saber: não avisa.
  const missingScope = active.length > 0 && !active.some((c) => (c.scopes ?? []).includes('ads_management'))

  return (
    <OnboardScreen
      ws={params.ws}
      accounts={accounts}
      templates={(templates ?? []) as OnboardTemplate[]}
      launches={(launches ?? []).map((l: any) => ({ ...l, daily_budget: Number(l.daily_budget) })) as OnboardLaunch[]}
      missingScope={missingScope}
      dbReady={!tErr}
    />
  )
}
