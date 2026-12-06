import { redirect } from 'next/navigation'

/** O menu "Agenda" virou "Onboard" (campanhas Meta padronizadas). */
export default function AgendaPage({ params }: { params: { ws: string } }) {
  redirect(`/a/${params.ws}/onboard`)
}
