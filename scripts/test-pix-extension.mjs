// Testa Ensinar/Gerar da extensão PIX em uma tela FALSA (nunca a Meta real). node scripts/test-pix-extension.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const dir = 'apps/extensions/undercut-pix/'
const src = (n) => fs.readFileSync(dir + n, 'utf8')
let pass = 0, fail = 0
const log = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`) }
const CODE = '00020101021226740014br.gov.bcb.pix2552pix.teste.com/qr/v2/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA5204000053039865802BR5924Facebook Servicos Online6009SAO PAULO62070503***6304ABCD'
const html = (o = {}) => `<div id="app"><button id="add">Adicionar fundos</button></div><script>
window.generated = 0; window.card = 0
const acc = new URL(location.href).searchParams.get('asset_id')
document.getElementById('add').onclick = () => {
  const d = document.createElement('div')
  d.innerHTML = '<input id="v" aria-label="Valor" type="text"><div role="radio" id="c" tabindex="0">Cartão ••1234</div>${o.noPix ? '' : '<div role="radio" id="p" tabindex="0">Pix</div>'}<button id="n">${o.next || 'Avançar'}</button>'
  document.getElementById('app').append(d)
  document.getElementById('c').onclick = () => window.card++
  document.getElementById('n').onclick = () => { window.generated++; const r = document.createElement('div'); r.innerHTML = '<p>Conta Teste</p><p>${o.noAcc ? '' : o.wrongAcc ? '999999999999999' : "' + acc + '"}</p><p>R$ ' + ${o.wrongAmt ? "'77,00'" : "document.getElementById('v').value"} + '</p><textarea>${CODE}</textarea>'; document.getElementById('app').append(r) }
}
</script>`
const browser = await chromium.launch()
const mk = async (account, opts, state) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await ctx.route('https://business.facebook.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html(opts) }))
  await page.goto(`https://business.facebook.com/billing?asset_id=${account}`)
  await page.evaluate((s) => {
    window.__ucPixTest = true
    window.store = structuredClone(s); window.captured = []
    window.chrome = { storage: { local: {
      get: async (k) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((x) => [x, structuredClone(window.store[x])])),
      set: async (o) => void Object.assign(window.store, structuredClone(o)),
      remove: async (k) => void delete window.store[k],
    } }, runtime: { sendMessage: async (m) => { window.captured.push(m.body); return { ok: true, message: 'Guardado' } } } }
  }, state)
  await page.addScriptTag({ content: src('reader.js') })
  await page.addScriptTag({ content: src('engine.js') })
  return page
}
const A = '111111111111111', B = '222222222222222'
// Ensinar
let p = await mk(A, {}, { learn: { steps: [], amount: 60, startUrl: 'x', tabId: 1 } })
await p.click('#add'); await p.fill('#v', '60,00'); await p.locator('#v').blur(); await p.click('#p'); await p.waitForTimeout(200); await p.click('#n')
await p.waitForFunction(() => window.store.recipe, null, { timeout: 8000 })
const recipe = await p.evaluate(() => window.store.recipe)
log(recipe.steps.map((s) => s.label).join('>') === 'Adicionar fundos>Valor>Pix>Avançar', 'aprende os passos na ordem')
log(!JSON.stringify(recipe).includes('60') && !JSON.stringify(recipe).includes(A) && !JSON.stringify(recipe).includes('0002'), 'não guarda valor, conta nem código')

const run = (o = {}) => ({ recipe, run: { account_id: B, amount: 85.5, step: 0, at: Date.now(), stepAt: Date.now(), tabId: 1, ...o } })
const text = (pg) => pg.locator('#uc-pix-banner').innerText()
// Gerar em outra conta
p = await mk(B, {}, run())
await p.waitForFunction(() => document.getElementById('uc-pix-banner')?.innerText.includes('VOCÊ clica'), null, { timeout: 15000 })
await p.waitForTimeout(2500)
log((await p.inputValue('#v')) === '85,50', 'digita o valor da outra conta')
log(await p.evaluate(() => window.generated === 0 && window.card === 0), 'para antes do clique final e não toca no cartão')
await p.click('#n')
await p.waitForFunction(() => window.captured.length, null, { timeout: 8000 })
log(await p.evaluate(([b, c]) => window.captured.length === 1 && window.captured[0].account_id === b && window.captured[0].amount === 85.5 && window.captured[0].code === c, [B, CODE]), 'depois do seu clique, guarda conta, valor e código certos')
await p.waitForTimeout(2500)
log(await p.evaluate(() => window.captured.length === 1 && window.generated === 1), 'guarda uma vez só')

for (const [name, acc, opts, msg, click] of [
  ['página de outra conta', A, {}, /não é da conta/, false],
  ['Pix de outra conta', B, { wrongAcc: true }, /diferente do endereço/, true],
  ['Pix sem número da conta na tela', B, { noAcc: true }, /Não achei o valor e o número/, true],
  ['Pix de outro valor', B, { wrongAmt: true }, /não é o pedido/, true],
]) {
  p = await mk(acc, opts, run())
  if (click) { await p.waitForFunction(() => document.getElementById('uc-pix-banner')?.innerText.includes('VOCÊ clica'), null, { timeout: 15000 }); await p.click('#n') }
  await p.waitForFunction(() => !window.store.run, null, { timeout: 10000 })
  await p.waitForTimeout(500)
  log(msg.test(await text(p)) && (await p.evaluate(() => window.captured.length === 0)), `para: ${name}`)
}
p = await mk(B, { noPix: true }, run())
await p.waitForFunction(() => !window.store.run, null, { timeout: 35000 })
log(/não achei "Pix"/.test(await text(p)) && (await p.evaluate(() => window.generated === 0)), 'para: opção Pix sumiu da tela')
const bad = { ...recipe, steps: [recipe.steps[0], { type: 'click', role: 'radio', label: 'Cartão ••#' }, recipe.steps[3]] }
p = await mk(B, {}, { ...run(), recipe: bad })
await p.waitForFunction(() => document.getElementById('uc-pix-banner')?.innerText.includes('passo é seu'), null, { timeout: 10000 })
log(await p.evaluate(() => window.card === 0), 'nunca clica em cartão, mesmo se tiver sido ensinado')
await browser.close()
console.log(`\n${pass} passou · ${fail} falhou`)
process.exit(fail ? 1 : 0)
