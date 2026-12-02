import { notFound } from 'next/navigation'
import { ClientPanel } from '../../../components/panel/ClientPanel'
import { loadPanel, resolvePanel } from '../../../lib/client-panel/data'
import { panelRange } from '../../../lib/client-panel/range'
import { spDate } from '../../../lib/meta/api'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
export const metadata = { title: 'Undercut — Painel de resultados', robots: { index: false, follow: false }, referrer: 'no-referrer' as const }

/** Painel público do cliente (link assinado, sem login): só leitura e só deste cliente. */
export default async function PanelPage({ params, searchParams }: { params: { token: string }; searchParams: Record<string, string | string[] | undefined> }) {
  const link = await resolvePanel(decodeURIComponent(params.token))
  if (!link) notFound()
  const today = spDate(0)
  const range = panelRange(searchParams.de, searchParams.ate, today)
  const data = await loadPanel(link, range).catch(() => {
    console.error('[painel] falha ao carregar', link.id.slice(0, 8))
    return null
  })
  return <ClientPanel name={link.clientName} range={range} today={today} data={data} />
}
