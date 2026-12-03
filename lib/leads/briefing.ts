/**
 * Ficha do lead por e-mail (só para o dono da conta): dados no método BANT, texto de abertura para
 * ligação e para WhatsApp, e botões "Ligar" (tel:) e "WhatsApp" (wa.me com a mensagem pronta).
 * Puro (sem rede) — testado em tests/leads-briefing.test.ts. Cores/logo da Undercut.
 *
 * Regra: o que vem dos dados é "indício" (nunca afirmado como fato); o que falta vira PERGUNTA
 * para confirmar na conversa.
 */

export type LeadBrief = {
  name: string
  category?: string | null
  city?: string | null
  uf?: string | null
  address?: string | null
  /** Só dígitos com DDI (5561999990000). */
  phone: string
  website?: string | null
  instagram?: string | null
  cnpj?: string | null
  /** Sócios/responsáveis (Receita Federal). */
  partners?: string[] | null
  /** Data de abertura do CNPJ (YYYY-MM-DD). */
  openedAt?: string | null
  capital?: number | null
  /** ME, EPP, Demais… */
  size?: string | null
  googleRating?: number | null
  googleReviews?: number | null
  /** Já anuncia na Meta? (Biblioteca de Anúncios) — null = não verificado. */
  adsActive?: boolean | null
  /** De onde veio: Receita, Google, mapa… */
  sources?: string[]
}

export type BantItem = { letter: 'B' | 'A' | 'N' | 'T'; title: string; known: string[]; ask: string }

export const SENDER = { name: 'Gabriel', company: 'Undercut' }

const BRAND = { bg: '#0B0B0C', panel: '#151517', line: '#2A2A2E', red: '#D7141F', redDark: '#B5121B', text: '#F7F5F1', muted: '#8E8A86', soft: '#CFCBC4' }
const LOGO = 'https://undercuthub.vercel.app/brand/icon128.png'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

/** (61) 99999-0000 */
export function fmtPhoneBr(digits: string): string {
  const d = digits.replace(/\D/g, '').replace(/^55/, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return digits
}

/** Celular (9º dígito) = provável WhatsApp; fixo = melhor ligar. */
export function isMobile(digits: string): boolean {
  const d = digits.replace(/\D/g, '').replace(/^55/, '')
  return d.length === 11 && d[2] === '9'
}

function monthsSince(iso: string, now: Date): number {
  const d = new Date(`${iso}T12:00:00-03:00`)
  return Math.max(0, (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth()))
}

/** BANT a partir dos dados: indícios conhecidos + a pergunta certa para confirmar. */
export function bant(l: LeadBrief, now = new Date()): BantItem[] {
  const b: string[] = []
  if (l.size) b.push(`Porte na Receita: ${l.size}`)
  if (l.capital && l.capital > 0) b.push(`Capital social: ${money(l.capital)}`)
  if (l.googleReviews != null) b.push(`${l.googleReviews} avaliações no Google${l.googleRating != null ? ` (nota ${l.googleRating.toLocaleString('pt-BR')})` : ''}`)
  if (l.adsActive === true) b.push('Já anuncia na Meta — tem verba de marketing')
  if (l.adsActive === false) b.push('Não encontramos anúncios ativos na Meta')

  const a: string[] = []
  if (l.partners?.length) a.push(`Sócio(s) na Receita: ${l.partners.slice(0, 3).join(', ')}`)

  const n: string[] = []
  if (!l.website) n.push('Sem site encontrado — paciente não acha a clínica fora das redes')
  if (!l.instagram) n.push('Instagram não encontrado nos dados públicos')
  if (l.googleReviews != null && l.googleReviews < 50) n.push('Poucas avaliações no Google — prova social fraca para facetas')
  if (l.adsActive === false) n.push('Sem anúncios: depende de indicação e busca orgânica')
  if (!n.length) n.push('Foco: aumentar avaliações de facetas e lentes com anúncios no Instagram')

  const t: string[] = []
  if (l.openedAt) {
    const m = monthsSince(l.openedAt, now)
    t.push(m <= 24 ? `Clínica aberta há ${m} mes(es) — fase de construir agenda` : `CNPJ aberto há ${Math.floor(m / 12)} ano(s)`)
  }

  return [
    { letter: 'B', title: 'Budget · orçamento', known: b, ask: 'Hoje vocês investem algo por mês em anúncios ou marketing? Quanto, mais ou menos?' },
    { letter: 'A', title: 'Authority · quem decide', known: a, ask: 'Quem decide sobre o marketing da clínica — você ou outro sócio? Quero falar com quem bate o martelo.' },
    { letter: 'N', title: 'Need · necessidade', known: n, ask: 'Quantas avaliações de facetas/lentes vocês fazem por mês? Gostariam de mais pacientes nesse procedimento?' },
    { letter: 'T', title: 'Timing · momento', known: t, ask: 'Vocês têm meta de agenda para os próximos 60 a 90 dias? Quando querem começar?' },
  ]
}

export function callOpening(l: LeadBrief): string {
  const where = l.city ? ` aqui de ${l.city}` : ''
  return `Bom dia! Falo com a ${l.name}? Meu nome é ${SENDER.name}, sou da ${SENDER.company}. A gente ajuda clínicas odontológicas${where} a encher a agenda de facetas e lentes de contato dental com anúncios no Instagram. Você tem dois minutinhos? Queria entender como vocês atraem pacientes hoje.`
}

export function whatsappOpening(l: LeadBrief): string {
  const where = l.city ? ` de ${l.city}` : ''
  return `Olá! Tudo bem? Sou o ${SENDER.name}, da ${SENDER.company}. Ajudamos clínicas odontológicas${where} a atrair pacientes para facetas e lentes com anúncios no Instagram e Facebook, com relatório semanal no WhatsApp mostrando quantos pacientes chegaram. Posso te mostrar em 10 minutos como funcionaria para a ${l.name}?`
}

export function callUrl(l: LeadBrief): string {
  return `tel:+${l.phone.replace(/\D/g, '')}`
}

export function whatsappUrl(l: LeadBrief): string {
  return `https://wa.me/${l.phone.replace(/\D/g, '')}?text=${encodeURIComponent(whatsappOpening(l))}`
}

/** E-mail HTML (tabelas e estilos inline: Gmail/Outlook ignoram CSS de <style> e flex). */
export function leadBriefingEmail(l: LeadBrief, opts: { test?: boolean; now?: Date; attendedUrl?: string | null; callLink?: string | null; whatsappLink?: string | null; solo?: boolean } = {}): { subject: string; html: string; text: string } {
  const now = opts.now ?? new Date()
  const items = bant(l, now)
  const place = [l.city, l.uf].filter(Boolean).join('/')
  const mobile = isMobile(l.phone)
  // Com botões por pessoa, o número só aparece depois do clique (o primeiro fica com a clínica).
  const locked = Boolean(opts.callLink && opts.whatsappLink)
  const callHref = opts.callLink ?? callUrl(l)
  const waHref = opts.whatsappLink ?? whatsappUrl(l)
  const subject = `${opts.test ? '[TESTE] ' : ''}Lead: ${l.name}${place ? ` · ${place}` : ''} — BANT e abordagem`

  const btn = (href: string, label: string, bg: string) =>
    `<a href="${esc(href)}" style="display:inline-block;background:${bg};color:#FFFFFF;text-decoration:none;font:700 15px Arial,Helvetica,sans-serif;padding:13px 22px;border-radius:6px;margin:4px 6px 4px 0">${label}</a>`
  const row = (k: string, v: string | null | undefined) =>
    v ? `<tr><td style="padding:3px 12px 3px 0;color:${BRAND.muted};font:13px Arial,Helvetica,sans-serif;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:3px 0;color:${BRAND.text};font:13px Arial,Helvetica,sans-serif">${v}</td></tr>` : ''

  const bantHtml = items
    .map(
      (it) => `
      <tr><td style="padding:0 0 12px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.panel};border:1px solid ${BRAND.line};border-left:4px solid ${BRAND.red};border-radius:6px">
          <tr><td style="padding:12px 14px">
            <div style="font:800 13px Arial,Helvetica,sans-serif;letter-spacing:1px;color:${BRAND.red}">${it.letter} · ${esc(it.title.toUpperCase())}</div>
            ${
              it.known.length
                ? `<div style="margin-top:6px;font:13px Arial,Helvetica,sans-serif;color:${BRAND.soft}">${it.known.map((k) => `• ${esc(k)} <span style="color:${BRAND.muted}">(indício)</span>`).join('<br>')}</div>`
                : `<div style="margin-top:6px;font:13px Arial,Helvetica,sans-serif;color:${BRAND.muted}">Sem dado público — confirme na conversa.</div>`
            }
            <div style="margin-top:8px;font:italic 13px Arial,Helvetica,sans-serif;color:${BRAND.text}">❓ Pergunte: “${esc(it.ask)}”</div>
          </td></tr>
        </table>
      </td></tr>`,
    )
    .join('')

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:${BRAND.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg}"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
  <tr><td style="padding:0 0 16px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:middle"><img src="${LOGO}" width="40" height="40" alt="Undercut" style="display:block;border-radius:8px"></td>
      <td style="vertical-align:middle;padding-left:10px;font:900 22px Impact,'Arial Black',Arial,sans-serif;letter-spacing:2px;color:${BRAND.text}">UNDERCUT</td>
      <td style="vertical-align:middle;padding-left:12px;font:11px 'Courier New',monospace;letter-spacing:2px;color:${BRAND.muted}">FICHA DE LEAD${opts.test ? ' · TESTE' : ''}</td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${BRAND.panel};border:1px solid ${BRAND.line};border-top:4px solid ${BRAND.red};border-radius:8px;padding:18px">
    <div style="font:800 24px Arial,Helvetica,sans-serif;color:${BRAND.text}">${esc(l.name)}</div>
    <div style="margin-top:2px;font:13px Arial,Helvetica,sans-serif;color:${BRAND.muted}">${esc([l.category, place].filter(Boolean).join(' · '))}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:12px">
      ${row('Telefone', `${locked ? 'aparece ao clicar em um botão' : esc(fmtPhoneBr(l.phone))} ${mobile ? '<span style="color:#4ADE80">· celular (provável WhatsApp)</span>' : '<span style="color:#FBBF24">· fixo — prefira ligar</span>'}`)}
      ${row('Endereço', l.address ? esc(l.address) : null)}
      ${row('Site', l.website ? `<a href="${esc(l.website)}" style="color:${BRAND.text}">${esc(l.website)}</a>` : null)}
      ${row('Instagram', l.instagram ? esc(l.instagram) : null)}
      ${row('CNPJ', l.cnpj ? esc(l.cnpj) : null)}
      ${row('Fontes', l.sources?.length ? esc(l.sources.join(', ')) : null)}
    </table>
    <div style="margin-top:14px">
      ${btn(callHref, '📞 Ligar agora', BRAND.red)}
      ${btn(waHref, '💬 Abrir no WhatsApp', '#16A34A')}
    </div>
  </td></tr>

  <tr><td style="padding:20px 0 8px;font:800 16px Arial,Helvetica,sans-serif;letter-spacing:1px;color:${BRAND.text}">MÉTODO BANT</td></tr>
  ${bantHtml}

  <tr><td style="padding:12px 0 8px;font:800 16px Arial,Helvetica,sans-serif;letter-spacing:1px;color:${BRAND.text}">COMO COMEÇAR</td></tr>
  <tr><td style="padding:0 0 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.panel};border:1px solid ${BRAND.line};border-radius:6px"><tr><td style="padding:12px 14px">
      <div style="font:800 13px Arial,Helvetica,sans-serif;color:${BRAND.red}">📞 NA LIGAÇÃO</div>
      <div style="margin-top:6px;font:14px Arial,Helvetica,sans-serif;line-height:1.5;color:${BRAND.text}">“${esc(callOpening(l))}”</div>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:0 0 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.panel};border:1px solid ${BRAND.line};border-radius:6px"><tr><td style="padding:12px 14px">
      <div style="font:800 13px Arial,Helvetica,sans-serif;color:#4ADE80">💬 NO WHATSAPP (já vai pronta no botão)</div>
      <div style="margin-top:6px;font:14px Arial,Helvetica,sans-serif;line-height:1.5;color:${BRAND.text}">“${esc(whatsappOpening(l))}”</div>
    </td></tr></table>
  </td></tr>

  ${opts.attendedUrl ? `<tr><td style="padding:2px 0 8px" align="center"><a href="${esc(opts.attendedUrl)}" style="display:inline-block;border:1px solid ${BRAND.line};color:${BRAND.text};text-decoration:none;font:700 13px Arial,Helvetica,sans-serif;padding:10px 18px;border-radius:6px">✅ Marcar como atendido</a></td></tr>` : ''}
  <tr><td style="padding:10px 0 0;font:11px Arial,Helvetica,sans-serif;line-height:1.5;color:${BRAND.muted}">
    Itens marcados como “indício” vêm de dados públicos e precisam ser confirmados na conversa. Depois do contato, marque no Undercut → Prospecção para este lead não voltar.
    <br>${locked && opts.solo ? 'Esta clínica foi enviada só para você. Ao entrar em contato, você recebe a próxima na hora. Não encaminhe este e-mail: os botões são só seus.' : locked ? 'O primeiro da equipe que clicar fica com a clínica; os outros recebem outra na hora. Não encaminhe este e-mail: os botões são só seus.' : 'Enviado só para você pelo Undercut.'}
  </td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `${l.name}${place ? ` — ${place}` : ''}`,
    `Telefone: ${locked ? 'aparece ao clicar' : fmtPhoneBr(l.phone)}${mobile ? ' (celular)' : ' (fixo)'}`,
    `Ligar: ${callHref}`,
    `WhatsApp: ${waHref}`,
    '',
    ...items.flatMap((it) => [`${it.letter} · ${it.title}`, ...it.known.map((k) => `  • ${k} (indício)`), `  Pergunte: ${it.ask}`]),
    '',
    `Ligação: ${callOpening(l)}`,
    '',
    `WhatsApp: ${whatsappOpening(l)}`,
    ...(opts.attendedUrl ? ['', `Marcar como atendido: ${opts.attendedUrl}`] : []),
  ].join('\n')

  return { subject, html, text }
}
