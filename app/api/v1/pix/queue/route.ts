import { authenticate, isResponse } from '@/lib/api/auth'
import { err, ok, preflight } from '@/lib/api/http'
import { ensureDaily, loadPixAccounts } from '@/lib/pix/service'

export const dynamic = 'force-dynamic'
export const OPTIONS = preflight

/** GET /api/v1/pix/queue — contas que esperam um Pix: { account_id, amount, client_name }. */
export async function GET(req: Request) {
  const auth = await authenticate(req, 'pix:ler')
  if (isResponse(auth)) return auth
  const db = auth.ctx.db
  try {
    await ensureDaily(db, auth.workspaceId, await loadPixAccounts(db, auth.workspaceId))
  } catch {
    return err(req, 'internal', 'Não consegui ler os abastecimentos.')
  }
  const { data, error } = await db
    .from('pix_topups')
    .select('id, external_account_id, account_name, client_name, amount')
    .eq('workspace_id', auth.workspaceId)
    .eq('status', 'aguardando_pix')
    .order('created_at')
  if (error) return err(req, 'internal', 'Não consegui ler os abastecimentos.')
  return ok(req, (data ?? []).map((t) => ({ id: t.id, account_id: String(t.external_account_id).replace(/^act_/, ''), account_name: t.account_name, client_name: t.client_name, amount: Number(t.amount) })))
}
