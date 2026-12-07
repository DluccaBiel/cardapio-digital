/**
 * Leads dos anúncios: o formulário da LP chega em /api/lp/lead, vira linha em `ad_leads` e uma ficha
 * no grupo de WhatsApp da equipe (Evolution, mesma conexão do menu Relatórios).
 *
 * Env (servidor): LP_LEADS_WORKSPACE (slug do workspace que recebe), LP_LEADS_GROUP (link de convite,
 * código ou JID do grupo) e, opcional, LP_LEADS_ORIGINS (origens aceitas, separadas por vírgula).
 * Nada daqui vai para log: nome e telefone são dados pessoais.
 */
import { z } from 'zod'

const txt = (max: number) => z.string().trim().max(max)

export const adLeadSchema = z.object({
  nome: txt(120).pipe(z.string().min(2)),
  telefone: txt(30),
  clinica: txt(160).optional().default(''),
  cidade: txt(120).optional().default(''),
  procedimento: txt(120).optional().default(''),
  faturamento: txt(60).optional().default(''),
  verba: txt(60).optional().default(''),
  prazo: txt(60).optional().default(''),
  nivel: z.enum(['quente', 'morno']).default('morno'),
  pagina: txt(60).optional().default('/'),
  origem: z.record(z.string().max(40), z.string().max(200)).optional().default({}),
  site: z.string().max(200).optional().default(''), // isca para robôs: precisa vir vazia
})
export type AdLeadInput = z.infer<typeof adLeadSchema>

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid'] as const

/** Só dígitos, sem o 55; aceita 10 ou 11 dígitos (DDD + número). */
export function brPhone(v: string): string | null {
  let d = v.replace(/\D/g, '')
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  return d.length === 10 || d.length === 11 ? d : null
}

export function pickUtm(o: Record<string, string>): Record<string, string> {
  const r: Record<string, string> = {}
  for (const k of UTM_KEYS) if (o[k]) r[k] = o[k]!.slice(0, 200)
  return r
}

/** Código do convite a partir do link (https://chat.whatsapp.com/XXXX), do código ou null se já for JID. */
export function groupTarget(v: string | undefined): { jid: string } | { invite: string } | null {
  const s = (v ?? '').trim()
  if (!s) return null
  if (/@g\.us$/.test(s)) return { jid: s }
  const m = s.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,40})/) ?? s.match(/^([A-Za-z0-9]{10,40})$/)
  return m ? { invite: m[1]! } : null
}

export function allowedOrigins(): string[] {
  return (process.env.LP_LEADS_ORIGINS ?? 'https://antigraviti-pied.vercel.app')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

const fmtPhone = (d: string) => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`)

function hora(now: Date) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(now)
}

/** Ficha do grupo: tudo o que a pessoa respondeu + origem do anúncio + link para chamar na hora. */
export function leadMessage(l: AdLeadInput, phone: string, now = new Date(), repeat = false): string {
  const linha = (rotulo: string, v?: string) => (v ? `${rotulo}: ${v}` : null)
  const o = pickUtm(l.origem)
  const origem = o.utm_source || (o.fbclid ? 'meta' : o.gclid ? 'google' : '')
  const wa = `https://wa.me/55${phone}?text=${encodeURIComponent(`Oi, ${l.nome.split(' ')[0]}! Aqui é da UNDERCUT. Recebemos seu diagnóstico${l.clinica ? ` da ${l.clinica}` : ''}.`)}`
  return [
    `${l.nivel === 'quente' ? '🔥 *LEAD QUENTE*' : '🟡 *LEAD MORNO*'} — LP${repeat ? ' (enviou de novo)' : ''}`,
    '',
    linha('👤 Nome', l.nome),
    linha('📱 WhatsApp', fmtPhone(phone)),
    linha('🏥 Clínica', l.clinica),
    linha('📍 Cidade', l.cidade),
    '',
    linha('Procedimento', l.procedimento),
    linha('Faturamento', l.faturamento),
    linha('Verba para anúncios', l.verba),
    linha('Quer começar', l.prazo),
    '',
    linha('Origem', [origem, o.utm_campaign, o.utm_content].filter(Boolean).join(' · ') || 'direto'),
    linha('Página', l.pagina),
    linha('Chegou', hora(now)),
    '',
    `⏱️ Chame em até 1 minuto: ${wa}`,
  ]
    .filter((x) => x !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
}
