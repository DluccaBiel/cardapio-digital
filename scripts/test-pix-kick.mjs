// A tela Abastecimento PIX do Undercut (FALSA) acorda a extensão na hora: ninguém abre o painel nem espera o relógio.
// Meta e Undercut falsos; a internet real fica bloqueada. PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node scripts/test-pix-kick.mjs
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
const R = '3216522264460300'
let queue = []
const captured = [], metaCalls = []
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucpix-'))
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'] })
ctx.on('page', (p) => { let n = 0; const iv = setInterval(() => { if (p.isClosed() || ++n > 20) return clearInterval(iv); if (p.url().startsWith('chrome-error')) p.reload().catch(() => undefined) }, 700) })
await ctx.route('https://undercuthub.vercel.app/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname.endsWith('/pix/queue')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: queue }) })
  if (u.pathname.endsWith('/pix/capture')) { captured.push(JSON.parse(r.request().postData())); queue = []; return r.fulfill({ status: 201, contentType: 'application/json', body: '{"data":{"client_name":"Rosa"}}' }) }
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<h1>Abastecimento PIX</h1><h2 id="w">2. Esperando o Pix da Meta (0)</h2><script>window.addEventListener('message', (e) => { if (e.data === 'novo') document.getElementById('w').textContent = '2. Esperando o Pix da Meta (1)' })</script>` })
})
await ctx.route('https://adsmanager.facebook.com/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname === '/api/graphql/') {
    const b = new URLSearchParams(r.request().postData() || '')
    if (b.get('fb_api_req_friendly_name') !== 'BillingThirdPartyAddFundsStateInitMutation') return r.fulfill({ contentType: 'application/json', body: '{"data":{}}' })
    const v = JSON.parse(b.get('variables'))
    metaCalls.push(v.input.billable_account_payment_legacy_account_id)
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { billing_add_funds: { paymentStep: { copy_code: pix('R'), amount: { amount_with_offset: String(Math.round(Number(v.input.payment_amount.amount) * 100)) }, payer_id: R, expiration_time: 1796400000 } } } }) })
  }
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<p>Cobrança</p><script>fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'X', lsd: 'Y', __user: '615', __a: '1', doc_id: '1', fb_api_req_friendly_name: 'BillingHubLoad', variables: '{}' }) })</script>` })
})
let [sw] = ctx.serviceWorkers()
if (!sw) sw = await ctx.waitForEvent('serviceworker')
await sw.evaluate(() => chrome.storage.local.set({ key: 'ck_live_teste' }))
await sw.evaluate(() => chrome.alarms.clearAll()) // sem o relógio: só o aviso da tela pode acordar a extensão
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((ok) => setTimeout(ok, 400)) } return false }
try {
  const p = await ctx.newPage()
  await p.goto('https://undercuthub.vercel.app/a/ws/abastecimento-pix')
  await p.waitForTimeout(3000)
  log(metaCalls.length === 0, 'sem pedido esperando: não faz nada')
  queue = [{ id: 'r', account_id: R, account_name: 'CA 001', client_name: 'Rosa Helena', amount: 320 }]
  await p.evaluate(() => window.postMessage('novo', '*'))
  log(await until(() => captured.length === 1, 30000), 'pedido novo no ponto 2: a extensão gera e guarda sozinha, sem abrir o painel')
  log(captured[0]?.account_id === R && captured[0]?.amount === 320, 'guarda com a conta e o valor do pedido')
  log(metaCalls.length === 1, 'gera um Pix só')
  await p.goto('https://undercuthub.vercel.app/a/ws/relatorios')
  log(metaCalls.length === 1, 'outras telas do Undercut não acordam a extensão')
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
