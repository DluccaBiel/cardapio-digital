import { notFound } from 'next/navigation'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { listProspectClients } from '../../../../lib/db/prospects'
import { ProspectScreen } from '../../../../components/hub/prospect/ProspectScreen'
import { LeadRadarPanel } from '../../../../components/hub/prospect/LeadRadarPanel'
import { loadRadarView } from '../../../../lib/leads/radar-view'
import { AdLeadsPanel } from '../../../../components/hub/prospect/AdLeadsPanel'
import { loadAdLeads } from '../../../../lib/leads/ad-leads-view'
import { metaCrmStatus } from '../../../../lib/leads/meta-crm-run'
import { createServerClient } from '../../../../lib/supabaseServer'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Undercut — Prospecção' }

export default async function ProspeccaoPage({ params }: { params: { ws: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace) notFound()

  const db = createServerClient()
  const [{ clients, missingColumns }, radar, ads, metaCrm] = await Promise.all([
    listProspectClients(workspace.id),
    loadRadarView(db, workspace.id),
    loadAdLeads(db, workspace.id),
    metaCrmStatus(workspace.id).catch(() => null),
  ])
  return (
    <ProspectScreen ws={workspace.slug} clients={clients} missingColumns={missingColumns} radar={<LeadRadarPanel ws={workspace.slug} view={radar} />}
      adLeads={<AdLeadsPanel ws={workspace.slug} view={ads} metaCrm={metaCrm} />}
      adLeadsNew={ads.leads.filter((l) => l.status === 'novo').length}
    />
  )
}
