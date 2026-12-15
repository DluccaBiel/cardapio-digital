import { NextResponse, type NextRequest } from 'next/server'
import { clientMetricsAction, clientStatusAction, clientStructureAction } from '../actions'

/**
 * Dados ao vivo do cliente por GET comum (não por server action): várias leituras saem ao mesmo tempo e não
 * esperam na fila atrás de "Sincronizar". Mesma sessão/RLS e as mesmas validações das actions.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest, { params }: { params: { ws: string; id: string } }) {
  const kind = req.nextUrl.searchParams.get('kind')
  let period: unknown = null
  try {
    period = JSON.parse(req.nextUrl.searchParams.get('period') || 'null')
  } catch {
    period = null
  }
  const res =
    kind === 'metrics' ? await clientMetricsAction(params.ws, params.id, period)
    : kind === 'structure' ? await clientStructureAction(params.ws, params.id, period)
    : kind === 'status' ? await clientStatusAction(params.ws, params.id)
    : { ok: false as const, error: 'Pedido inválido.' }
  return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
}
