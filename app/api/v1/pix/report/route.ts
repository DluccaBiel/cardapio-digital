import { z } from 'zod'
import { authenticate, isResponse } from '@/lib/api/auth'
import { err, ok, preflight, readJson } from '@/lib/api/http'

export const dynamic = 'force-dynamic'
export const OPTIONS = preflight

const body = z.object({
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        // Texto curto para a tela (ex.: "a tela da Meta não respondeu em 3 min"). Nunca código Pix.
        message: z.string().trim().min(1).max(300),
      }),
    )
    .min(1)
    .max(50),
})

/**
 * POST /api/v1/pix/report — a extensão conta o que aconteceu com cada pedido que ela tentou gerar.
 * Só escreve no aviso (`error`) de pedidos ainda "esperando o Pix da Meta". Não muda status nem valor.
 */
export async function POST(req: Request) {
  const auth = await authenticate(req, 'pix:escrever')
  if (isResponse(auth)) return auth
  const p = body.safeParse(await readJson(req))
  if (!p.success) return err(req, 'validation_failed', 'Envie os pedidos e as mensagens.')
  let updated = 0
  for (const i of p.data.items) {
    // Nunca guarda nada que pareça um código Pix.
    const message = i.message.replace(/0002\d{2}[0-9A-Za-z.*\-/ ]{20,}/g, '[código]').slice(0, 300)
    const { data } = await auth.ctx.db
      .from('pix_topups')
      .update({ error: `Extensão: ${message}` })
      .eq('workspace_id', auth.workspaceId)
      .eq('id', i.id)
      .eq('status', 'aguardando_pix')
      .select('id')
    updated += data?.length ?? 0
  }
  return ok(req, { updated })
}
