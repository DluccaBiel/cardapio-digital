/**
 * Assistente do Abastecimento PIX — regras puras (sem rede, roda no navegador e nos testes).
 * Lê o retrato da tela e diz o que fazer agora, do mais urgente ao menos urgente.
 * Só SUGERE: nada é pedido, gerado ou enviado sem um clique do usuário.
 */

export type Tone = 'danger' | 'warn' | 'info' | 'ok'
export type Insight = { tone: Tone; text: string; action?: 'whatsapp' | 'failed' | 'mobile' | 'send' | 'request' | 'sync' | 'accounts' }

export type AssistInput = {
  now: number
  extensionSeenAt: string | null
  whatsappOk: boolean | null
  stale: boolean
  accounts: { clientName: string; due: boolean; daysLeft: number | null; amount: number; problem: string | null; busy: boolean }[]
  waiting: { clientName: string; createdAt: string }[]
  ready: { clientName: string; expiresAt: string | null }[]
  sending: number
  failed: number
}

/** Extensão "ativa" = usou a chave nos últimos 5 min (ela consulta a fila a cada minuto). */
export const EXTENSION_ONLINE_MS = 5 * 60_000
export const extensionOnline = (seenAt: string | null, now: number) => Boolean(seenAt && now - Date.parse(seenAt) < EXTENSION_ONLINE_MS)

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const names = (l: string[]) => (l.length <= 3 ? l.join(', ') : `${l.slice(0, 3).join(', ')} e mais ${l.length - 3}`)
const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`
}

export function pixInsights(i: AssistInput): Insight[] {
  const out: Insight[] = []
  const online = extensionOnline(i.extensionSeenAt, i.now)

  if (i.whatsappOk === false && (i.ready.length || i.sending)) out.push({ tone: 'danger', action: 'whatsapp', text: 'WhatsApp desconectado: os Pix prontos não saem. Conecte em Relatórios → Conexões.' })
  if (i.failed) out.push({ tone: 'danger', action: 'failed', text: `${i.failed} Pix não enviado(s). Veja no grupo se chegou antes de conferir de novo.` })

  const expiring = i.ready.filter((t) => t.expiresAt && Date.parse(t.expiresAt) - i.now < 24 * 3_600_000)
  if (expiring.length) out.push({ tone: 'warn', action: 'send', text: `Vence em menos de 24 h: ${names(expiring.map((t) => t.clientName))}. Envie logo ou gere outro.` })
  if (i.ready.length) out.push({ tone: 'info', action: 'send', text: `${i.ready.length} Pix pronto(s) para conferir e enviar.` })

  if (i.waiting.length) {
    const oldest = i.waiting.map((w) => w.createdAt).sort()[0]
    if (online) out.push({ tone: 'info', text: `A extensão está gerando ${i.waiting.length} Pix na Meta (esperando há ${ago(oldest, i.now)}).` })
    else
      out.push({
        tone: 'warn',
        action: 'mobile',
        text: `${i.waiting.length} pedido(s) esperando e a extensão está parada${i.extensionSeenAt ? ` (vista há ${ago(i.extensionSeenAt, i.now)})` : ''}. Longe do computador? Use "Gerar pelo celular" em cada pedido.`,
      })
  }

  const due = i.accounts.filter((a) => a.due && !a.busy && !a.problem)
  if (due.length) {
    const urgent = due.filter((a) => a.daysLeft !== null && a.daysLeft < 1)
    out.push({
      tone: urgent.length ? 'warn' : 'info',
      action: 'request',
      text: `${due.length} conta(s) precisando de Pix sem pedido aberto${urgent.length ? ` (${names(urgent.map((a) => a.clientName))} acaba hoje)` : ''}. Sugestão: ${brl(due.reduce((s, a) => s + a.amount, 0))} no total.`,
    })
  }
  if (i.stale) out.push({ tone: 'warn', action: 'sync', text: 'Saldos lidos há mais de 3 horas. Sincronize antes de pedir.' })
  const broken = i.accounts.filter((a) => a.problem)
  if (broken.length) out.push({ tone: 'info', action: 'accounts', text: `${broken.length} conta(s) sem cliente ou grupo: ${names(broken.map((a) => a.clientName))}.` })

  if (!out.length) out.push({ tone: 'ok', text: 'Tudo em dia. Nenhuma conta precisa de Pix agora.' })
  return out
}
