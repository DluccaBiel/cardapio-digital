/**
 * Entrega da ficha do lead no grupo da equipe (Evolution) — usada na chegada (/api/lp/lead) e no
 * reenvio automático (relógios /api/cron/whatsapp e /api/cron/leads).
 *
 * Por que existe o reenvio: o WhatsApp roda num servidor nosso (hoje no PC, por túnel). Se ele estiver
 * fora no minuto em que a pessoa preenche, o lead fica guardado em `ad_leads` com `notify_error` e, antes,
 * nunca mais ia para o grupo. Agora cada volta do relógio tenta de novo até entregar (até 48 h).
 * Nada daqui vai para log: nome e telefone são dados pessoais.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureOpen } from '../whatsapp/dispatch'
import { EvolutionError, instanceName, inviteInfo, sendText } from '../whatsapp/evolution'
import { type AdLeadInput, groupTarget, leadMessage } from './ad-leads'

let groupJid: string | null = null // cache do JID resolvido pelo convite

/** Manda a ficha no grupo. Devolve null se entregou, ou o motivo (sem dados pessoais). */
export async function deliverLead(workspaceId: string, l: AdLeadInput, phone: string, when: Date, repeat: boolean, note = ''): Promise<string | null> {
  try {
    const target = groupTarget(process.env.LP_LEADS_GROUP)
    if (!target) throw new EvolutionError('Grupo da equipe não configurado (LP_LEADS_GROUP).')
    const inst = instanceName(workspaceId)
    if (!(await ensureOpen(inst))) throw new EvolutionError('WhatsApp desconectado (Relatórios → Conexões).')
    if ('jid' in target) groupJid = target.jid
    else if (!groupJid) groupJid = (await inviteInfo(inst, target.invite)).jid
    await sendText(inst, groupJid, (note ? `${note}\n` : '') + leadMessage(l, phone, when, repeat))
    return null
  } catch (e) {
    return e instanceof EvolutionError ? e.message.slice(0, 300) : 'Falha ao enviar no grupo.'
  }
}

type Row = {
  id: string
  name: string
  phone: string
  clinic: string | null
  city: string | null
  procedure: string | null
  revenue: string | null
  budget: string | null
  timeline: string | null
  page: string | null
  utm: Record<string, string> | null
  notify_error: string | null
  created_at: string
}

const RETRYING = 'Reenviando…'

/**
 * Reenvia as fichas que não chegaram ao grupo (até 48 h, no máx. `max` por volta, mais antigas primeiro).
 * Só pega lead que JÁ falhou (notify_error preenchido) — o que está chegando agora é da própria rota.
 * Reserva atômica (troca o motivo para "Reenviando…") para duas voltas simultâneas não mandarem duas vezes.
 */
export async function retryUndelivered(db: SupabaseClient, max = 5): Promise<{ sent: number; failed: number; pending: number }> {
  const slug = process.env.LP_LEADS_WORKSPACE?.trim()
  if (!slug) return { sent: 0, failed: 0, pending: 0 }
  const { data: ws } = await db.from('workspaces').select('id').eq('slug', slug).maybeSingle()
  if (!ws) return { sent: 0, failed: 0, pending: 0 }
  const since = new Date(Date.now() - 48 * 3600_000).toISOString()
  // Reserva presa (função caiu no meio) volta a valer depois de 3 min.
  const stale = new Date(Date.now() - 3 * 60_000).toISOString()
  const { data } = await db
    .from('ad_leads')
    .select('id, name, phone, clinic, city, procedure, revenue, budget, timeline, page, utm, notify_error, created_at')
    .eq('workspace_id', ws.id)
    .is('notified_at', null)
    .not('notify_error', 'is', null)
    .gte('created_at', since)
    .order('created_at', { ascending: true })
    .limit(20)
  const rows = ((data ?? []) as Row[]).filter((r) => r.notify_error !== RETRYING || r.created_at < stale)
  let sent = 0
  let failed = 0
  for (const r of rows.slice(0, max)) {
    const { data: claimed } = await db
      .from('ad_leads')
      .update({ notify_error: RETRYING })
      .eq('id', r.id)
      .is('notified_at', null)
      .eq('notify_error', r.notify_error!)
      .select('id')
    if (!claimed?.length) continue
    const l: AdLeadInput = {
      nome: r.name,
      telefone: r.phone,
      clinica: r.clinic ?? '',
      cidade: r.city ?? '',
      procedimento: r.procedure ?? '',
      faturamento: r.revenue ?? '',
      verba: r.budget ?? '',
      prazo: r.timeline ?? '',
      pagina: r.page ?? '/',
      origem: r.utm ?? {},
      site: '',
    }
    const reason = await deliverLead(ws.id as string, l, r.phone, new Date(r.created_at), false, '⚠️ Reenvio: o WhatsApp estava fora quando este lead chegou. Chame agora.')
    await db
      .from('ad_leads')
      .update(reason ? { notify_error: reason } : { notified_at: new Date().toISOString(), notify_error: null })
      .eq('id', r.id)
    if (reason) {
      failed++
      break // servidor do WhatsApp ainda fora: tenta de novo na próxima volta
    }
    sent++
  }
  return { sent, failed, pending: Math.max(0, rows.length - sent) }
}
