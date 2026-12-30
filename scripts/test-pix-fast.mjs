// v0.11.0 — sem botão na página, conta sem código vai para a tela, rota lembrada, telas em paralelo, nova tentativa rápida.
// Base: telas FALSAS de scripts/test-pix-screen.mjs (nunca a Meta real).
// Coleta automática PELA TELA (contas da segunda tela, dLocal) num Chrome de teste com telas FALSAS — nunca a Meta real.
// O pedido direto é recusado → a extensão abre a conta, escolhe Outra/valor/PIX, confere o total, Avançar,
// pega a janela que a Meta abriria (third_party_initialization) e lê o código na dLocal (botão "Copiar código").
// PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-screen.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let pass = 0, fail = 0
const log = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`) }
const ext = path.resolve('apps/extensions/undercut-pix')
const crc = (s) => { let c = 0xffff; for (const ch of s) { c ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff } return c.toString(16).toUpperCase().padStart(4, '0') }
const f = (id, v) => id + String(v.length).padStart(2, '0') + v
const pix = (n) => { const s = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('25', `pix.dlocal.com/qr/${n}`)) + f('52', '0000') + f('53', '986') + f('58', 'BR') + f('59', 'DLOCAL') + f('60', 'SAO PAULO') + f('62', f('05', '***')) + '6304'; return s + crc(s) }
const D = '2337409858502640'
const D2 = '2447409858502640', D3 = '2557409858502640'
let queue = [
  { id: 'd', account_id: D, account_name: 'Conta D', client_name: 'Cliente D', amount: 300 },
  { id: 'd2', account_id: D2, account_name: 'Conta D2', client_name: 'Cliente D2', amount: 300 },
  { id: 'd3', account_id: D3, account_name: 'Conta D3', client_name: 'Cliente D3', amount: 300 },
]
const detailsOpen = new Set(); let maxParallel = 0
let shownAmount = 300 // o que a dLocal mostra
let cardDefault = false // tela com o cartão já marcado
const captured = [], mutations = []
const details = () => `<!doctype html><title>Gerenciador</title><h1>CA 03</h1><div role="button" id="add"><span>Adicionar saldo</span></div><div id="app"></div><script>
fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', lsd: 'SEGREDO-LSD', __user: '61550000000000', __a: '1', doc_id: '111', fb_api_req_friendly_name: 'BillingHubLoad', variables: '{}' }) })
document.getElementById('add').onclick = () => {
  const d = document.createElement('div'); d.setAttribute('role', 'dialog')
  d.innerHTML = '<h2>Adicionar fundos</h2><div role="button" id="outra">Outra</div><label for="v">Valor</label><input id="v" type="text">' +
    '<div role="radio" id="pix" aria-checked="${cardDefault ? 'false' : 'true'}">PIX <span>Recomendação</span></div><div role="radio" id="card" aria-checked="${cardDefault ? 'true' : 'false'}">Cartão de crédito ou débito</div>' +
    '<p>Valor total</p><p id="tot">R$ 7.965,54</p><div role="button" id="next">Avançar</div>'
  document.getElementById('app').append(d)
  const v = document.getElementById('v')
  v.addEventListener('input', () => { const n = Number(v.value.replace(/[^\\d,]/g, '').replace(',', '.')); document.getElementById('tot').textContent = 'R$ ' + n.toFixed(2).replace('.', ',') })
  for (const id of ['pix', 'card']) document.getElementById(id).onclick = () => { for (const o of ['pix', 'card']) document.getElementById(o).setAttribute('aria-checked', String(o === id)) }
  document.getElementById('next').onclick = () => {
    const w = window.open('')
    setTimeout(() => { w.location.href = 'https://www.facebook.com/billing_interfaces/third_party_initialization/?billing_token=SEGREDO-TOKEN'; d.innerHTML = '<p>Continue a adicionar saldo à sua conta com PIX</p><div role="button">Voltar para PIX</div>' }, 400)
  }
}
</script>`
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucpix-'))
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'] /* nunca a internet real */ })
await ctx.route('https://undercuthub.vercel.app/api/v1/pix/**', async (r) => {
  if (r.request().url().endsWith('/queue')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: queue }) })
  if (r.request().url().endsWith('/report')) return r.fulfill({ contentType: 'application/json', body: '{"data":{"ok":true}}' }) // linha de status, não é Pix
  captured.push(JSON.parse(r.request().postData()))
  return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ data: { client_name: 'Cliente D' } }) })
})
// Redireciona pela página (o 302 do Playwright não passa pela rota falsa da dLocal em janela aberta pela extensão).
await ctx.route('https://www.facebook.com/billing_interfaces/**', (r) => r.fulfill({ contentType: 'text/html', body: `<script>location.replace('https://facebook.dlocal.com/fb-payments?payment_method_code=PQ&signed_request=X')</script>` }))
await ctx.route('https://facebook.dlocal.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<p>Meta</p><p>Valor a pagar: R$ ${shownAmount}</p><div class="copy-button"><button data-clipboard-text="${pix('D' + shownAmount)}">Copiar código</button></div>` }))
await ctx.route('https://adsmanager.facebook.com/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname === '/api/graphql/') {
    const b = new URLSearchParams(r.request().postData() || '')
    if (b.get('fb_api_req_friendly_name') === 'BillingThirdPartyAddFundsStateInitMutation') {
      const acc = JSON.parse(b.get('variables')).input.billable_account_payment_legacy_account_id
      mutations.push(acc)
      // Conta D: a Meta responde, mas sem código e sem tela da EBANX (caso Alva/Pingo de 09/12/2026).
      if (acc === D) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { billing_add_funds: { paymentStep: { copy_code: null, payer_id: D, amount: { amount_with_offset: '30000' } } } } }) })
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ errors: [{ summary: 'Forma de pagamento não disponível' }] }) })
    }
    return r.fulfill({ contentType: 'application/json', body: '{"data":{}}' })
  }
  if (u.pathname.includes('/details')) { const a = u.searchParams.get('act'); detailsOpen.add(a); maxParallel = Math.max(maxParallel, detailsOpen.size); setTimeout(() => detailsOpen.delete(a), 6000) }
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: details() })
})
// Aba aberta pela extensão antes do Playwright interceptar cai em erro de DNS (só no teste): recarrega uma vez.
ctx.on('page', (p) => { let n = 0; const iv = setInterval(() => { if (p.isClosed() || ++n > 90) return clearInterval(iv); if (p.url().startsWith('chrome-error')) p.evaluate(() => location.reload()).catch(() => p.reload().catch(() => undefined)) }, 700) })
if (process.env.DBG) {
  ctx.on('page', (p) => p.on('framenavigated', (fr) => fr === p.mainFrame() && console.log('NAV', (Date.now() % 100000), fr.url().slice(0, 90))))
  ctx.on('page', (p) => { p.on('console', (m) => console.log('CONSOLE', p.url().slice(0, 60), m.text().slice(0, 200))); p.on('pageerror', (e) => console.log('PAGEERR', e.message)) })
  setTimeout(async () => { for (const p of ctx.pages()) console.log('DOM', p.url(), JSON.stringify(await p.evaluate(() => document.documentElement.innerText.slice(0, 300)).catch((e) => String(e)))) }, Number(process.env.DBG_AT || 25000))
}
let [sw] = ctx.serviceWorkers()
if (!sw) sw = await ctx.waitForEvent('serviceworker')
await sw.evaluate(() => chrome.storage.local.set({ key: 'ck_live_teste' }))
const tick = () => sw.evaluate(() => self.ucAutoTick())
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
try {
  // 1) Sem botão flutuante na página da Meta
  const p = await ctx.newPage()
  await p.goto(`https://adsmanager.facebook.com/adsmanager/billing_hub/accounts`)
  await wait(1500)
  const [tab] = await sw.evaluate(() => chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' }))
  const flags = await sw.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, func: () => ({ gen: Boolean(window.__ucPixGen), float: Boolean(window.__ucPixFloat), hosts: document.querySelectorAll('body > div[style*="position:fixed"], html > div[style*="position:fixed"]').length }) }).then((x) => x[0].result), tab.id)
  log(flags.gen && !flags.float && flags.hosts === 0, 'página da Meta sem botão flutuante (geração automática carregada)')

  // 2) Rodada: D (sem código) vai para a tela; D2/D3 (recusadas) também — em paralelo
  const t0 = Date.now()
  const r1 = await tick()
  while (captured.length < 3 && Date.now() - t0 < 60000) await wait(500)
  log(captured.length === 3 && new Set(captured.map((c) => c.account_id)).size === 3, `as 3 contas guardadas pela tela (${captured.length})`)
  log(/Cliente D:/.test(r1) && !/não devolveu código nem tela/.test(r1), 'conta sem código não para: segue a tela sozinha')
  log(maxParallel === 1, `uma conta por vez (no máx. ${maxParallel} tela aberta)`)
  const routes = await sw.evaluate(async () => (await chrome.storage.local.get('routes')).routes || {})
  log(typeof routes[D] === 'number' && typeof routes[D2] === 'number', 'lembra que essas contas geram pela tela')

  // 3) Próxima vez: vai direto para a tela, sem pedir à Meta pelo caminho direto
  await wait(6000)
  const before = mutations.length
  await sw.evaluate(() => chrome.storage.local.set({ retryAt: {}, autoLock: 0 }))
  queue = [{ id: 'd9', account_id: D, account_name: 'Conta D', client_name: 'Cliente D', amount: 300 }]
  await tick()
  log(mutations.length === before, 'conta conhecida: não repete o pedido direto')

  // 4) Nada gerado → nova tentativa em ~3 min (não 15)
  await sw.evaluate(() => chrome.storage.local.set({ retryAt: {}, autoLock: 0 }))
  queue = [{ id: 'bad', account_id: 'abc', account_name: 'x', client_name: 'Cliente X', amount: 300 }]
  await tick()
  const ra = await sw.evaluate(async () => ((await chrome.storage.local.get('retryAt')).retryAt || {}).bad - Date.now())
  log(ra > 0 && ra <= 16 * 60_000, `pedido com erro volta a ser tentado (${Math.round(ra / 60000)} min)`)
  const alarm = await sw.evaluate(() => chrome.alarms.get('uc-pix-auto'))
  log(alarm && alarm.periodInMinutes === 0.5, 'relógio a cada 30 s')
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`
${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
