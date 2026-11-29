import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabaseAdmin'
import { instanceName, sendText } from '@/lib/whatsapp/evolution'
import { brVariants, isOptOut } from '@/lib/whatsapp/schedule'
import { webhookSecret } from '@/lib/whatsapp/session'

export const dynamic = 'force-dynamic'

/**
 * POST /api/whatsapp/webhook?token=… — avisos da Evolution API:
 *  - QRCODE_UPDATED: QR novo na tela;  CONNECTION_UPDATE: conectou/caiu (status real sem esperar a tela);
 *  - MESSAGES_UPSERT: resposta de lead → "SAIR" vira opt-out (LGPD); outra resposta marca "respondeu".
 * Token = EVOLUTION_WEBHOOK_SECRET (ou CRON_SECRET). Nunca grava conteúdo de mensagens.
 */
export async function POST(req: Request) {
  const secret = webhookSecret()
  const given = new URL(req.url).searchParams.get('token') ?? ''
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    return new Response('unauthorized', { status: 401 })
  }
  const body = (await req.json().catch(() => null)) as any
  const event = String(body?.event ?? '').toLowerCase().replace(/_/g, '.')
  const instance = String(body?.instance ?? '')
  if (!instance.startsWith('undercut-')) return Response.json({ ok: true, ignored: true })

  const db = createAdminClient()
  const { data: sessions } = await db.from('whatsapp_sessions').select('workspace_id')
  const ws = (sessions ?? []).map((s) => s.workspace_id as string).find((id) => instanceName(id) === instance)
  if (!ws) return Response.json({ ok: true, ignored: true })
  const data = body?.data ?? {}

  if (event === 'qrcode.updated') {
    const b64: string | null = data?.qrcode?.base64 ?? data?.base64 ?? null
    if (b64) {
      await db
        .from('whatsapp_sessions')
        .update({ status: 'qr', qr_data_url: b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`, qr_updated_at: new Date().toISOString() })
        .eq('workspace_id', ws)
    }
  } else if (event === 'connection.update') {
    const state = String(data?.state ?? '')
    if (state === 'open') {
      const jid = String(data?.wuid ?? data?.ownerJid ?? '')
      await db
        .from('whatsapp_sessions')
        .update({
          status: 'ready',
          desired_state: 'connected',
          qr_data_url: null,
          last_error: null,
          connected_at: new Date().toISOString(),
          ...(jid ? { phone: jid.split('@')[0]!.split(':')[0] } : {}),
          ...(data?.profileName ? { display_name: String(data.profileName).slice(0, 120) } : {}),
        })
        .eq('workspace_id', ws)
    } else if (state === 'close') {
      await db.from('whatsapp_sessions').update({ status: 'disconnected', qr_data_url: null }).eq('workspace_id', ws)
    }
  } else if (event === 'messages.upsert') {
    const msgs: any[] = Array.isArray(data) ? data : [data]
    for (const m of msgs) {
      const jid = String(m?.key?.remoteJid ?? '')
      if (m?.key?.fromMe || !jid.endsWith('@s.whatsapp.net')) continue
      const text = m?.message?.conversation ?? m?.message?.extendedTextMessage?.text ?? ''
      const { data: leads } = await db.from('prospect_leads').select('id, status').eq('workspace_id', ws).in('phone', brVariants(jid.split('@')[0]!)).limit(1)
      const lead = leads?.[0]
      if (!lead) continue
      if (isOptOut(text)) {
        await db.from('prospect_leads').update({ status: 'opt_out' }).eq('workspace_id', ws).eq('id', lead.id)
        await db.from('broadcast_recipients').update({ status: 'ignorado', error: 'pediu para sair' }).eq('workspace_id', ws).eq('lead_id', lead.id).eq('status', 'pendente')
        await sendText(instance, jid, 'Pronto! Você não receberá mais mensagens nossas. 👍').catch(() => undefined)
      } else if (lead.status === 'na_fila' || lead.status === 'contatado') {
        await db.from('prospect_leads').update({ status: 'respondeu' }).eq('workspace_id', ws).eq('id', lead.id)
      }
    }
  }
  return Response.json({ ok: true })
}
