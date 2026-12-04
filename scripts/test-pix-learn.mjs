// Carrega a extensão PIX de verdade num Chrome de teste e simula o Gerenciador (tela FALSA, nunca a Meta real).
// Confere o botão flutuante, o "Aprender" e que o relatório não leva segredos. node scripts/test-pix-learn.mjs
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let pass = 0, fail = 0
const log = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`) }
const ext = path.resolve('apps/extensions/undercut-pix')
const ACC = '1117845110874869'
const CODE = '00020101021226740014br.gov.bcb.pix2552pix.teste.com/qr/v2/C7D01CBA68A983CD4651189A183358DA5204000053039865802BR5924Facebook Servicos Online6009SAO PAULO62070503***63040767'
const page = `<!doctype html><title>Gerenciador</title><div id="app"><button id="add">Adicionar fundos</button></div><script>
document.getElementById('add').onclick = async () => {
  await fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', lsd: 'SEGREDO-LSD', doc_id: '9876543210', fb_api_req_friendly_name: 'BillingPrepayFundsDialogQuery', variables: JSON.stringify({ paymentAccountID: '${ACC}' }) }) })
  const d = document.createElement('div')
  d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Adicionar fundos')
  d.innerHTML = '<input id="v" aria-label="Valor"><div role="radio" id="p" tabindex="0">Pix</div><button id="n">Continuar</button>'
  document.getElementById('app').append(d)
  document.getElementById('n').onclick = async () => {
    const r = await fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_dtsg: 'SEGREDO-DTSG', doc_id: '1234567890', fb_api_req_friendly_name: 'BillingCreatePixPrepayMutation', variables: JSON.stringify({ input: { payment_account_id: '${ACC}', amount: { amount: document.getElementById('v').value.replace(',', '.'), currency: 'BRL' }, payment_method: 'PIX', email: 'dono@empresa.com' } }) }) })
    const j = await r.json()
    const x = document.createElement('div')
    x.innerHTML = '<p>BM Teste</p><p>${ACC}</p><p>R$ 60,00</p><textarea id="code"></textarea>'
    document.getElementById('app').append(x)
    document.getElementById('code').value = j.data.billing_create_pix.qr_code_string
  }
}
</script>`
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucpix-'))
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'ucpix-dl-'))
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, acceptDownloads: true, downloadsPath: downloads, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--host-resolver-rules=MAP * ~NOTFOUND'] /* nunca a internet real: só as telas falsas abaixo */ })
await ctx.route('https://adsmanager.facebook.com/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname === '/api/graphql/') {
    const body = new URLSearchParams(r.request().postData() || '')
    const name = body.get('fb_api_req_friendly_name')
    return r.fulfill({ contentType: 'application/json', body: (name === 'BillingCreatePixPrepayMutation' ? '' : 'for (;;);') + JSON.stringify(name === 'BillingCreatePixPrepayMutation' ? { data: { billing_create_pix: { qr_code_string: CODE, amount: 60, expiration_time: 1796400000, account_id: ACC } } } : { data: { billable_account: { id: ACC, balance: { amount: '20.00' } }, page: { ads_manager_access_token: 'EAABsbCS1iHgBTIsBv2uQRZBC3iUUYZAwnNcSkuJ', name: 'Gabriel Dlucca Oliveira' }, viewer: { logout_hash: 'Afmm1B2KolDxO3EgaZI', cuid: 'AYjo4VM56K7bpwfcUNC8D' }, step: { billing_token: 'AfuzKkfIsezKOYVVlXXMZMYfBHwU', __typename: 'XFBBilling3PPIXNativePaymentStep' } } }) })
  }
  return r.fulfill({ contentType: 'text/html; charset=utf-8', body: page })
})
let [sw] = ctx.serviceWorkers()
if (!sw) sw = await ctx.waitForEvent('serviceworker')
const p = await ctx.newPage()
// Clica no botão do painel rodando código no mundo da extensão (o site não tem acesso a ele).
const press = async (id, value) => {
  const [tab] = await sw.evaluate(() => chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' }))
  return sw.evaluate(([tabId, id, value]) => chrome.scripting.executeScript({ target: { tabId }, func: (id, value) => { const r = window.__ucPixRoot; if (!r) return 'sem painel'; const el = r.getElementById(id); if (!el) return 'sem ' + id; if (value !== undefined) el.value = value; el.click(); return 'ok' }, args: [id, value ?? null] }).then((x) => x[0].result), [tab.id, id, value])
}
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
try {
  await p.goto(`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${ACC}&business_id=794676664421311`)
  await p.waitForTimeout(1500)
  const vw = p.viewportSize() || { width: 1280, height: 720 }
  const fab = { x: vw.width - 18 - 26, y: vw.height - 18 - 26 }
  const hasHost = await p.evaluate(() => [...document.documentElement.children].some((e) => e.tagName === 'DIV' && e.style.zIndex === '2147483646'))
  log(hasHost, 'botão flutuante aparece no Gerenciador')
  await p.mouse.click(fab.x, fab.y)
  const r1 = await sw.evaluate(() => 1) && (await press('amt', '60,00'))
  const r2 = await press('start')
  log(r1 === 'ok' && r2 === 'ok', 'abre o painel e começa a aprender')
  await p.waitForTimeout(500)
  await p.click('#add')
  await p.fill('#v', '60,00')
  await p.locator('#v').blur()
  await p.click('#p')
  await p.click('#n')
  await p.waitForFunction(() => document.getElementById('code')?.value.startsWith('000201'))
  await p.waitForTimeout(1200)
  await press('stop')
  await p.waitForTimeout(800)
  const dl = p.waitForEvent('download')
  await press('down')
  const file = await (await dl).path()
  const rep = fs.readFileSync(file, 'utf8')
  log(/BillingCreatePixPrepayMutation/.test(rep) && /CÓDIGO PIX EM: data\.billing_create_pix\.qr_code_string/.test(rep), 'relatório mostra o pedido que gera o Pix e onde vem o código')
  log(/"payment_account_id":"\{CONTA\}"/.test(rep) && /"amount":"\{VALOR\}"/.test(rep) && /"payment_method":"PIX"/.test(rep), 'relatório mostra onde vão conta, valor e a opção PIX')
  log(/doc_id":"1234567890"/.test(rep), 'relatório guarda o identificador do pedido')
  log(/clicou "Adicionar fundos"/.test(rep) && /digitou \{VALOR\}/.test(rep) && /clicou "Pix"/.test(rep) && /janela "Adicionar fundos"/.test(rep), 'relatório mostra os cliques e a janela')
  log(/achei o código, a conta e o valor/.test(rep), 'relatório confirma o Pix na tela')
  log(!/SEGREDO|1117845110874869|000201|dono@empresa|60,00|60\.00|794676664421311|EAAB|Afmm|AYjo|Afuz|Gabriel/.test(rep), 'relatório sem token, conta, código, e-mail, valor ou nome')
  log(/XFBBilling3PPIXNativePaymentStep/.test(rep), 'relatório mostra o tipo da tela do Pix')
  fs.writeFileSync(path.join(os.tmpdir(), 'relatorio-pix-exemplo.txt'), rep)
  log(errors.length === 0, `sem erros na página ${errors.slice(0, 2).join(' | ')}`)
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
