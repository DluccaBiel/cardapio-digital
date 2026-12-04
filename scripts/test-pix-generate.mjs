// Extensão PIX de verdade num Chrome de teste: gera o Pix pelo pedido da Meta (FALSO) para a fila do Undercut (FALSO).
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
const queue = [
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
const p = await ctx.newPage()
const press = async (sel) => {
  const [tab] = await sw.evaluate(() => chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' }))
  return sw.evaluate(([tabId, sel]) => chrome.scripting.executeScript({ target: { tabId }, func: (sel) => {
    const r = window.__ucPixRoot; if (!r) return 'sem painel'
    if (sel === 'fab') { r.querySelector('.fab').click(); return 'ok' }
    if (sel === 'msg') return r.getElementById('msg').textContent
    if (sel === 'queue') return r.getElementById('queue').innerText
    const el = sel.startsWith('#') ? r.querySelector(sel) : [...r.querySelectorAll('button')].find((b) => b.textContent.startsWith(sel))
    if (!el) return 'sem ' + sel
    el.click(); return 'ok'
  }, args: [sel] }).then((x) => x[0].result), [tab.id, sel])
}
const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await p.waitForTimeout(400) } return false }
try {
  await p.goto(`https://adsmanager.facebook.com/adsmanager/billing_hub/accounts/details/?act=${A}`)
  await p.waitForTimeout(1500)
  await press('fab')
  log(await until(async () => (await press('queue')).includes('Cliente C')), 'botão mostra a fila do Undercut')
  await press('Gerar Pix de todos')
  log(await until(async () => /Confira e dê o OK/.test(await press('msg')), 60000), 'gera todos, um por vez')
  const msg = await press('msg')
  log(metaCalls.length === 3 && metaCalls.every((c) => c.dtsg === 'SEGREDO-DTSG' && c.doc === '28901527459549962' && c.v.input.credential_id === 'platformized_ebanx_pix_BR' && c.v.input.network_id === 'platformized_ebanx_pix_BR'), 'pede à Meta sempre com PIX e a sessão da própria aba')
  log(metaCalls[1].v.input.payment_amount.amount === '45.50' && metaCalls[1].v.input.billable_account_payment_legacy_account_id === B && metaCalls[0].v.input.actor_id === '61550000000000', 'conta, valor e usuário certos em cada pedido')
  // No Chrome de teste, a aba aberta pela extensão nasce antes da página falsa ficar pronta: recarrega uma vez.
  await sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: 'https://pay.ebanx.com/*' }); if (t) await chrome.tabs.reload(t.id) })
  log(await until(() => captured.length >= 2, 30000), 'guardou A direto e B pela tela da EBANX')
  const a = captured.find((x) => x.account_id === A), b = captured.find((x) => x.account_id === B)
  log(a?.code === pix('A') && a.amount === 60 && b?.code === pix('B') && b.amount === 45.5, 'cada código foi para a conta certa')
  log(!captured.some((x) => x.account_id === C) && /Cliente C: a Meta devolveu outra conta/.test(msg), 'conta trocada pela Meta é recusada')
  const store = JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null)))
  log(!/SEGREDO/.test(store), 'sessão da Meta não sai da página')
  // Você gera pela tela (o código só vem na resposta, não aparece escrito): guarda sozinho no pedido igual.
  const before = captured.length
  await p.evaluate(() => fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', doc_id: '28901527459549962', fb_api_req_friendly_name: 'BillingThirdPartyAddFundsStateInitMutation', variables: JSON.stringify({ input: { actor_id: '61550000000000', billable_account_payment_legacy_account_id: '1117845110874869', client_mutation_id: '1', credential_id: 'platformized_ebanx_pix_BR', network_id: 'platformized_ebanx_pix_BR', payment_amount: { amount: '60.00', currency: 'BRL' } } }) }) }))
  log(await until(() => captured.length === before + 1, 20000) && captured[captured.length - 1].account_id === A && captured[captured.length - 1].amount === 60 && captured[captured.length - 1].code === pix('A'), 'Pix gerado por você pela tela é guardado sozinho no pedido certo')
  // Pix de valor que não tem pedido: não guarda sozinho.
  await p.evaluate(() => fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', doc_id: '28901527459549962', fb_api_req_friendly_name: 'BillingThirdPartyAddFundsStateInitMutation', variables: JSON.stringify({ input: { billable_account_payment_legacy_account_id: '1117845110874869', credential_id: 'platformized_ebanx_pix_BR', network_id: 'platformized_ebanx_pix_BR', payment_amount: { amount: '99.00', currency: 'BRL' } } }) }) }))
  await p.waitForTimeout(3000)
  log(captured.length === before + 1, 'Pix sem pedido igual (outro valor) não é guardado sozinho')
  // reaprende quando você gera pela tela
  await p.evaluate(() => fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', doc_id: '555555555', fb_api_req_friendly_name: 'BillingThirdPartyAddFundsStateInitMutation', variables: JSON.stringify({ input: { actor_id: '61550000000000', billable_account_payment_legacy_account_id: '1117845110874869', client_mutation_id: '1', credential_id: 'platformized_ebanx_pix_BR', network_id: 'platformized_ebanx_pix_BR', payment_amount: { amount: '60', currency: 'BRL' }, upl_logging_data: { external_flow_id: 'upl_1764800000000_abc' } } }) }) }))
  log(await until(async () => (await sw.evaluate(() => chrome.storage.local.get('pixTemplate'))).pixTemplate?.docId === '555555555'), 'reaprende o pedido quando você gera pela tela')
  const t = (await sw.evaluate(() => chrome.storage.local.get('pixTemplate'))).pixTemplate
  log(!JSON.stringify(t).includes('1117845110874869') && t.vars.input.payment_amount.amount === '{VALOR}' && t.fmt === 0, 'molde aprendido sem conta e sem valor')
  // molde de cartão nunca é aceito
  await p.evaluate(() => fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'X', doc_id: '666666666', fb_api_req_friendly_name: 'BillingThirdPartyAddFundsStateInitMutation', variables: JSON.stringify({ input: { billable_account_payment_legacy_account_id: '1117845110874869', credential_id: 'credit_card_1', network_id: 'card', payment_amount: { amount: '60', currency: 'BRL' } } }) }) }))
  await p.waitForTimeout(1500)
  log((await sw.evaluate(() => chrome.storage.local.get('pixTemplate'))).pixTemplate.docId === '555555555', 'nunca aprende pedido de cartão')
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
