// Coleta AUTOMÁTICA da extensão PIX num Chrome de teste: gera o Pix pelo pedido da Meta (FALSO) para a fila do Undercut (FALSO).
// Conta A: a Meta devolve o código direto. Conta B: a Meta manda para a tela da EBANX (falsa). Conta C: a Meta devolve OUTRA conta.
// PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-generate.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let pass = 0, fail = 0
const log = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`) }
const ext = path.resolve('apps/extensions/undercut-pix')
const crc = (s) => { let c = 0xffff; for (const ch of s) { c ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff } return c.toString(16).toUpperCase().padStart(4, '0') }
const f = (id, v) => id + String(v.length).padStart(2, '0') + v
const pix = (n) => { const s = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('25', `pix.ebanx.com/qr/v2/${n}`)) + f('52', '0000') + f('53', '986') + f('58', 'BR') + f('59', 'Facebook Servicos Online') + f('60', 'SAO PAULO') + f('62', f('05', '***')) + '6304'; return s + crc(s) }
const A = '1117845110874869', B = '2227845110874869', C = '3337845110874869'
let queue = [
  { id: 'a', account_id: A, account_name: 'Conta A', client_name: 'Cliente A', amount: 60 },
  { id: 'b', account_id: B, account_name: 'Conta B', client_name: 'Cliente B', amount: 45.5 },
  { id: 'c', account_id: C, account_name: 'Conta C', client_name: 'Cliente C', amount: 30 },
]
const captured = [], metaCalls = []
const page = `<!doctype html><title>Gerenciador</title><p>Cobrança</p><script>
fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', lsd: 'SEGREDO-LSD', __user: '61550000000000', __a: '1', doc_id: '111', fb_api_req_friendly_name: 'BillingHubLoad', variables: '{}' }) })
</script>`
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucpix-'))
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'] /* nunca a internet real: só as telas falsas abaixo */ })
await ctx.route('https://undercuthub.vercel.app/api/v1/pix/**', async (r) => {
  if (r.request().headers()['x-api-key'] !== 'ck_live_teste') return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"message":"sem chave"}}' })
  if (r.request().url().endsWith('/queue')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: queue }) })
  captured.push(JSON.parse(r.request().postData()))
  return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ data: { client_name: 'ok' } }) })
})
await ctx.route('https://pay.ebanx.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<h1>Pague com Pix</h1><p>R$ 45,50</p><input value="${pix('B')}">` }))
await ctx.route('https://adsmanager.facebook.com/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname === '/api/graphql/') {
    const b = new URLSearchParams(r.request().postData() || '')
    const name = b.get('fb_api_req_friendly_name')
    if (name !== 'BillingThirdPartyAddFundsStateInitMutation') return r.fulfill({ contentType: 'application/json', body: '{"data":{}}' })
    const v = JSON.parse(b.get('variables'))
    metaCalls.push({ dtsg: b.get('fb_dtsg'), doc: b.get('doc_id'), v })
    const acc = v.input.billable_account_payment_legacy_account_id
    const cents = String(Math.round(Number(v.input.payment_amount.amount) * 100))
    const step = acc === A ? { copy_code: pix('A'), amount: { amount_with_offset: cents }, payer_id: A, expiration_time: 1796400000 }
      : acc === B ? { copy_code: null, download_link: 'https://pay.ebanx.com/p/abc', amount: { amount_with_offset: cents }, payer_id: B }
      : { copy_code: pix('C'), amount: { amount_with_offset: cents }, payer_id: A }
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { billing_add_funds: { paymentStep: step } } }) })
  }
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: page })
})
let [sw] = ctx.serviceWorkers()
if (!sw) sw = await ctx.waitForEvent('serviceworker')
await sw.evaluate(() => chrome.storage.local.set({ key: 'ck_live_teste' }))

const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((ok) => setTimeout(ok, 400)) } return false }
const tick = () => sw.evaluate(() => self.ucAutoTick())
try {
  queue = [queue[0]]
  const tabsBefore = (await ctx.pages()).length
  const r1 = await tick()
  log(/Pix de R\$\s60,00 guardado/.test(r1) && captured.length === 1 && captured[0].account_id === A, 'sem abrir nada: gera e guarda sozinho')
  log(metaCalls.length === 1 && metaCalls[0].v.input.credential_id === 'platformized_ebanx_pix_BR', 'pede à Meta só PIX')
  await new Promise((ok) => setTimeout(ok, 4000))
  log((await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' })).length)) === 0, 'fecha a aba que abriu')
  const r2 = await tick()
  log(metaCalls.length === 1 && r2 === 'nada novo', 'não gera de novo o mesmo pedido')
  log((await sw.evaluate(() => chrome.action.getBadgeText({}))) === '1', 'ícone mostra quantos esperam')
  await sw.evaluate(() => chrome.storage.local.set({ auto: false }))
  queue = [{ id: 'z', account_id: B, account_name: 'Conta B', client_name: 'Cliente B', amount: 10 }]
  log((await tick()) === 'desligado' && metaCalls.length === 1, 'desligado: não gera')
  await sw.evaluate(() => chrome.storage.local.set({ auto: true, key: null }))
  log((await tick()) === 'sem login' && metaCalls.length === 1, 'sem login no Undercut: não faz nada')
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
