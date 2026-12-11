// Relatório do que a extensão aprendeu. Só campos escolhidos: nunca a chave, o código Pix, valor, e-mail ou números.
function pixReport({ version, recipe, learn, run, log, auto = true, autoLast, pixTemplate, tried, routes }) {
  const hide = (s) => String(s ?? '').replace(/000201\S*/g, '[pix]').replace(/ck_live_\S+/g, '[chave]').replace(/\S+@\S+/g, '[email]').replace(/\d[\d.,]*/g, '#').slice(0, 160)
  const step = (s, i) => `${i + 1}. ${s.type === 'amount' ? 'DIGITA O VALOR em' : 'clica em'} "${hide(s.label)}" (${hide(s.role)})${s.page ? ` · página ${hide(s.page)}` : ''}${s.box ? ` · janela "${hide(s.box)}"` : ''}${s.same > 1 ? ` · ATENÇÃO: ${Number(s.same)} iguais na tela` : ''}`
  const url = (u) => { try { const x = new URL(String(u).replace('{CONTA}', 'CONTA')); return hide(x.host + x.pathname) } catch { return '-' } }
  const out = [`RELATÓRIO UNDERCUT PIX v${version}`, '']
  out.push(`COLETA AUTOMÁTICA: ${auto ? 'ligada' : 'desligada'}`)
  out.push(pixTemplate ? `Pedido da Meta aprendido: ${hide(pixTemplate.name)} · doc ${String(pixTemplate.docId).replace(/\D/g, '')}` : 'Pedido da Meta: usando o padrão (ainda não reaprendeu pela tela)')
  out.push(`Pedidos esperando nova tentativa: ${Object.keys(tried || {}).length}`)
  out.push(`Contas que geram pela tela (dLocal): ${Object.values(routes || {}).filter((r) => typeof r === 'number' && Date.now() - r < 864e5).length}`)
  if (autoLast) out.push(`Última coleta ${new Date(autoLast.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}:`, ...autoLast.lines.map((l) => `- ${String(l).replace(/000201\S*/g, '[pix]').replace(/\d{6,}/g, '#')}`))
  out.push('')
  if (recipe) out.push(`Passos de tela (modo antigo): ${recipe.steps.length}. Começa em: ${url(recipe.startUrl)}`, ...recipe.steps.map(step), '(o último passo é sempre seu)')
  else out.push('Passos de tela (modo antigo "Ensinar"): nenhum. Não é usado pela coleta automática.')
  if (learn) out.push('', `ENSINO EM ANDAMENTO: ${learn.steps.length} passos. Começa em: ${url(learn.startUrl)}`, ...learn.steps.map(step))
  if (run) out.push('', `GERANDO: parou no passo ${Number(run.step) + 1}.`)
  out.push('', 'AVISOS:', ...((log || []).slice(-30).map((l) => `- ${hide(l)}`)))
  return out.join('\n')
}
if (typeof module !== 'undefined') module.exports = { pixReport }

// Relatório do "Aprender" (botão flutuante). Mesmo cuidado: sem números de conta, valores, código Pix, tokens ou e-mails.
function pixStudyReport(s, version) {
  const hide = (v) => String(v ?? '').replace(/000201\S*/g, '{CODIGO_PIX}').replace(/\S+@\S+/g, '{email}').replace(/(?<!doc_id":"|\d)\d{5,}/g, '{id}')
  const min = (a, b) => `${Math.max(0, Math.round(((a || 0) - (b || 0)) / 1000))}s`
  const out = [
    `RELATÓRIO DE APRENDIZADO · UNDERCUT PIX v${version}`,
    `Gravado por ${min(s.endedAt || Date.now(), s.startedAt)} · conta {CONTA} · valor {VALOR}`,
    `Tela final: ${hide(s.pixScreen || 'ainda gravando')}`,
    '',
    `PÁGINAS (${(s.pages || []).length}):`, ...(s.pages || []).map((p) => `- ${hide(p)}`),
    '',
    `CLIQUES (${(s.clicks || []).length}):`, ...(s.clicks || []).map((c, i) => `${i + 1}. [+${min(c.at, s.startedAt)}] ${c.role === 'campo' ? hide(c.label) : `clicou "${hide(c.label)}" (${hide(c.role)})`}${c.box ? ` · janela "${hide(c.box)}"` : ''} · ${hide(c.page)}`),
  ]
  const net = s.net || []
  const key = (n) => (n.pixIn && n.pixIn.length ? 0 : /pay|bill|fund|pix|prepa|balance|checkout|charge/i.test(`${n.name} ${n.path}`) ? 1 : n.method !== 'GET' ? 2 : 3)
  out.push('', `PEDIDOS DO SITE (${net.length}; os do Pix primeiro):`)
  ;[...net].sort((a, b) => key(a) - key(b) || a.at - b.at).forEach((n, i) => {
    out.push(`${i + 1}. [+${min(n.at, s.startedAt)}] ${n.method} ${hide(n.path)} → ${n.status}${n.name ? ` · ${hide(n.name)}` : ''}${n.pixIn && n.pixIn.length ? ` · CÓDIGO PIX EM: ${n.pixIn.join(', ')}` : ''}`)
    if (key(n) <= 2) {
      if (n.query && Object.keys(n.query).length) out.push(`   endereço: ${hide(JSON.stringify(n.query)).slice(0, 600)}`)
      if (n.request) out.push(`   envia: ${hide(JSON.stringify(n.request)).slice(0, 2500)}`)
      if (n.response) out.push(`   recebe: ${hide(JSON.stringify(n.response)).slice(0, 2500)}`)
    }
  })
  out.push('', 'Sem tokens, cookies, cabeçalhos, números de conta, valores, e-mails ou código Pix.')
  return out.join('\n')
}
if (typeof module !== 'undefined') module.exports.pixStudyReport = pixStudyReport
