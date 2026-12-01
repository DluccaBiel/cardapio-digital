import { notFound } from 'next/navigation'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { listProspectClients } from '../../../../lib/db/prospects'
import { ProspectScreen } from '../../../../components/hub/prospect/ProspectScreen'
import { LeadRadarPanel } from '../../../../components/hub/prospect/LeadRadarPanel'
import { loadRadarView } from '../../../../lib/leads/radar-view'
import { createServerClient } from '../../../../lib/supabaseServer'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Undercut — Prospecção' }

export default async function ProspeccaoPage({ params }: { params: { ws: string } }) {
  const workspace = await getWorkspaceBySlug(params.ws)
  if (!workspace) notFound()

  const [{ clients, missingColumns }, radar] = await Promise.all([listProspectClients(workspace.id), loadRadarView(createServerClient(), workspace.id)])
  return <ProspectScreen ws={workspace.slug} clients={clients} missingColumns={missingColumns} radar={<LeadRadarPanel ws={workspace.slug} view={radar} />} />
}
