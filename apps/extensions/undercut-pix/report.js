// Relatório do que a extensão aprendeu. Só campos escolhidos: nunca a chave, o código Pix, valor, e-mail ou números.
function pixReport({ version, recipe, learn, run, log }) {
  const hide = (s) => String(s ?? '').replace(/000201\S*/g, '[pix]').replace(/ck_live_\S+/g, '[chave]').replace(/\S+@\S+/g, '[email]').replace(/\d[\d.,]*/g, '#').slice(0, 160)
  const step = (s, i) => `${i + 1}. ${s.type === 'amount' ? 'DIGITA O VALOR em' : 'clica em'} "${hide(s.label)}" (${hide(s.role)})${s.page ? ` · página ${hide(s.page)}` : ''}${s.box ? ` · janela "${hide(s.box)}"` : ''}${s.same > 1 ? ` · ATENÇÃO: ${Number(s.same)} iguais na tela` : ''}`
  const url = (u) => { try { const x = new URL(String(u).replace('{CONTA}', 'CONTA')); return hide(x.host + x.pathname) } catch { return '-' } }
  const out = [`RELATÓRIO UNDERCUT PIX v${version}`, '']
  if (recipe) out.push(`APRENDEU ${recipe.steps.length} passos. Começa em: ${url(recipe.startUrl)}`, ...recipe.steps.map(step), '(o último passo é sempre seu)')
  else out.push('AINDA NÃO TERMINOU DE APRENDER.')
  if (learn) out.push('', `ENSINO EM ANDAMENTO: ${learn.steps.length} passos. Começa em: ${url(learn.startUrl)}`, ...learn.steps.map(step))
  if (run) out.push('', `GERANDO: parou no passo ${Number(run.step) + 1}.`)
  out.push('', 'AVISOS:', ...((log || []).slice(-30).map((l) => `- ${hide(l)}`)))
  return out.join('\n')
}
if (typeof module !== 'undefined') module.exports = { pixReport }
