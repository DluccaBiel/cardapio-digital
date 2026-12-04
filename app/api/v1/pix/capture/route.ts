import { z } from 'zod'
import { audit } from '@/lib/audit'
import { authenticate, isResponse } from '@/lib/api/auth'
import { err, ok, preflight, readJson } from '@/lib/api/http'
import { capturePix } from '@/lib/pix/service'

export const dynamic = 'force-dynamic'
export const OPTIONS = preflight

const body = z.object({
  /** Número da conta de anúncio lido NA TELA da Meta — é ele que define o cliente. */
  account_id: z.string().regex(/^(act_)?\d{5,25}$/),
  amount: z.number().min(1).max(20000),
  code: z.string().min(50).max(700),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
})

/** POST /api/v1/pix/capture — guarda o Pix gerado para conferência. NUNCA envia ao cliente. */
export async function POST(req: Request) {
  const auth = await authenticate(req, 'pix:escrever')
  if (isResponse(auth)) return auth
  const p = body.safeParse(await readJson(req))
  if (!p.success) return err(req, 'validation_failed', 'Informe a conta, o valor e o código Pix.')
  try {
    const r = await capturePix(auth.ctx.db, auth.workspaceId, { accountId: p.data.account_id, amount: p.data.amount, code: p.data.code, expiresAt: p.data.expires_at ?? null, via: 'extensao' })
    if (!r.ok) return err(req, 'conflict', r.error)
    await audit({ workspaceId: auth.workspaceId, actorType: 'api_key', actorId: auth.keyId, action: 'pix_topup.capture', entityType: 'pix_topup', entityId: r.id, metadata: { via: 'extensao', amount: p.data.amount } })
    return ok(req, { id: r.id, client_name: r.clientName, status: 'aguardando_ok' }, { status: 201 })
  } catch {
    return err(req, 'internal', 'Não consegui guardar o Pix.')
  }
}
