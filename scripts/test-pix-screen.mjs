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
let queue = [{ id: 'd', account_id: D, account_name: 'Conta D', client_name: 'Cliente D', amount: 300 }]
let shownAmount = 300 // o que a dLocal mostra
let cardDefault = false // tela com o cartão já marcado
const captured = [], mutations = []
const usedCodes = new Set() // códigos que o Undercut já recebeu em outro abastecimento (409)
// Desde 14/12/2026 (EBANX): 'popup' = window.open (antigo) · 'anchor' = link <a target=_blank> para a EBANX ·
// 'silent' = o Pix é criado mas nada aparece (só em "Fundos pré-pagos pendentes" depois de recarregar).
let mode = 'popup'
let pendingAmount = 0 // Pix já criado e pendente nesta conta (aparece na página)
const created = []
const EB = (n) => `https://customer-local-latam.ebanx.com/pix/checkout?hash=H${n}`
const SHIM = (u) => `https://l.facebook.com/l.php?u=${encodeURIComponent(u)}&h=AT0`
let hideLoads = 0, delayLoads = 0 // o Pix criado só aparece nos pendentes depois de N carregamentos (Meta lenta)
let pendingVia = 'menu' // 'menu' = só pelo menu "Mais opções" · 'data' = também nos dados da página (como a Meta real)
let pendingHost = 'ebanx' // 'dlocal' = link do pendente em pay.dlocal.com (voucher com o código num campo, visto em 16/12/2026)
const DL = (n) => `https://pay.dlocal.com/apm-frontend/voucher/N-${n}?source=gmf`
const pendLink = (n) => (pendingHost === 'dlocal' ? DL(n) : EB(n))
const pendingData = () => pendingAmount && pendingVia === 'data' ? `<script type="application/json">{"node":{"__isXFBIPaymentSettingsCard":"XFBPaymentSettingsPendingPaymentsCard","transactions":{"nodes":[{"credential":{"display_name":"PIX","instrument_type":"PIX"},"total_amount":{"formatted_amount":"R$${pendingAmount},00"},"altpay_metadata":{"due_date":"2026-12-15","download_link":${JSON.stringify(pendLink(pendingAmount)).replace(/\//g, '\\/')}}}]}}}</script>` : ''
let deadAmount = 0 // Pix morto ("Data de vencimento indisponível") de mesmo valor na lista
const deadHtml = () => deadAmount ? `<div><div><span>PIX: R$${deadAmount},00</span><span>Data de vencimento indisponível</span></div><div role="button" id="dead"><span>Mais opções</span></div></div>` : ''
const pendingHtml = () => pendingData() + (deadAmount && !pendingAmount ? '<h3>Fundos pré-pagos pendentes</h3>' + deadHtml() : '') + (pendingAmount ? `<h3>Fundos pré-pagos pendentes</h3>${deadHtml()}<div><div><span>PIX: R$${pendingAmount},00</span><span>Expira em 14/12/2026</span></div><div role="button" id="more"><span>Mais opções</span></div></div>` : '')
const details = () => `<!doctype html><title>Gerenciador</title><h1>CA 03</h1><div><h3>Fundos disponíveis</h3><div role="button"><span>Mais opções</span></div></div><div role="button" id="add"><span>Adicionar saldo</span></div><div id="app"></div>${pendingHtml()}<h3>Atividade de pagamento</h3><script>
const more = document.getElementById('more')
if (more) more.onclick = () => { const m = document.createElement('div'); m.setAttribute('role', 'menu'); m.innerHTML = '<a href="${SHIM(pendLink(pendingAmount))}" target="_blank"><span>Baixar</span></a>'; document.body.append(m) }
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
    if ('${mode}' !== 'popup') {
      fetch('/api/graphql/', { method: 'POST', body: new URLSearchParams({ fb_api_req_friendly_name: 'FakeCreatePix', amount: v.value }) })
      if ('${mode}' === 'silent') { d.style.display = 'none'; return }
      const n = Number(v.value.replace(/[^\\d,]/g, '').replace(',', '.'))
      setTimeout(() => { d.innerHTML = '<p>Continue com PIX</p><a href="https://l.facebook.com/l.php?u=' + encodeURIComponent('https://customer-local-latam.ebanx.com/pix/checkout?hash=H' + n) + '" target="_blank"><span>Abrir PIX</span></a>'; d.querySelector('a').click() }, 400)
      return
    }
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
  const cap = JSON.parse(r.request().postData())
  if (usedCodes.has(cap.code)) return r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'conflict', message: 'Este código Pix já foi usado em outro abastecimento.' } }) })
  captured.push(cap)
  return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ data: { client_name: 'Cliente D' } }) })
})
// Redireciona pela página (o 302 do Playwright não passa pela rota falsa da dLocal em janela aberta pela extensão).
await ctx.route('https://www.facebook.com/billing_interfaces/**', (r) => r.fulfill({ contentType: 'text/html', body: `<script>location.replace('https://facebook.dlocal.com/fb-payments?payment_method_code=PQ&signed_request=X')</script>` }))
await ctx.route('https://facebook.dlocal.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<p>Meta</p><p>Valor a pagar: R$ ${shownAmount}</p><div class="copy-button"><button data-clipboard-text="${pix('D' + shownAmount)}">Copiar código</button></div>` }))
await ctx.route('https://pay.dlocal.com/**', (r) => { const n = new URL(r.request().url()).pathname.split('N-')[1]; return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<title>APM Frontend</title><p>R$ ${n},00</p><input type="text" readonly value="${pix('L' + n)}"><button>COPIE CÓDIGO PIX</button>` }) })
await ctx.route('https://customer-local-latam.ebanx.com/**', (r) => { const n = new URL(r.request().url()).searchParams.get('hash').slice(1); return r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<p>EBANX</p><p>Total: R$ ${n}.00</p><p>Código Pix</p><p>${pix('E' + n)}</p>` }) })
await ctx.route('https://adsmanager.facebook.com/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname === '/api/graphql/') {
    const b = new URLSearchParams(r.request().postData() || '')
    if (b.get('fb_api_req_friendly_name') === 'FakeCreatePix') { const n = Number(b.get('amount').replace(/[^\d,]/g, '').replace(',', '.')); created.push(n); pendingAmount = n; hideLoads = delayLoads; return r.fulfill({ contentType: 'application/json', body: '{"data":{}}' }) }
    if (b.get('fb_api_req_friendly_name') === 'BillingThirdPartyAddFundsStateInitMutation') { mutations.push(1); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ errors: [{ summary: 'Forma de pagamento não disponível' }] }) }) }
    return r.fulfill({ contentType: 'application/json', body: '{"data":{}}' })
  }
  if (hideLoads > 0) { hideLoads--; const keep = pendingAmount; pendingAmount = 0; const h = details(); pendingAmount = keep; return r.fulfill({ contentType: 'text/html; charset=utf-8', body: h }) }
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
const reset = (keepMaybe = false) => sw.evaluate((k) => chrome.storage.local.set({ retryAt: {}, autoLock: 0, ...(k ? {} : { maybe: {} }) }), keepMaybe)
const waitCap = async (n, ms = 60000) => { const t = Date.now(); while (captured.length < n && Date.now() - t < ms) await new Promise((ok) => setTimeout(ok, 500)) }
try {
  if (!process.env.ONLY) {
  const r1 = await tick()
  log(mutations.length === 1, 'tenta primeiro o pedido direto (recusado: nada criado)')
  log(/abrindo a segunda tela/.test(r1), `segue a tela sozinho: ${r1.split('\n').pop()}`)
  const t0 = Date.now()
  while (!captured.length && Date.now() - t0 < 30000) await new Promise((ok) => setTimeout(ok, 500))
  log(captured.length === 1 && captured[0].account_id === D && captured[0].amount === 300 && captured[0].code === pix('D300'), 'lê o código na dLocal e guarda com a conta e o valor do pedido')
  await new Promise((ok) => setTimeout(ok, 6000))
  const left = await sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url).filter((u) => /facebook|dlocal/.test(u)))
  log(left.length === 0, `fecha as abas que abriu ${left.join(' ')}`)

  // dLocal mostra outro valor → não guarda
  await reset(); shownAmount = 250
  await tick()
  await new Promise((ok) => setTimeout(ok, 8000))
  log(captured.length === 1, 'valor diferente na dLocal: nada é guardado')

  // Cartão marcado por padrão → a extensão troca para PIX e confere
  await reset(); shownAmount = 300; cardDefault = true
  await tick()
  const t1 = Date.now()
  while (captured.length < 2 && Date.now() - t1 < 30000) await new Promise((ok) => setTimeout(ok, 500))
  log(captured.length === 2, 'com cartão marcado, troca para PIX antes de avançar')

  // Conta da aba diferente do pedido → para
  await reset(); cardDefault = false
  queue = [{ id: 'e', account_id: 'abc', account_name: 'x', client_name: 'Cliente E', amount: 300 }]
  const r4 = await tick()
  log(captured.length === 2 && /inválid/.test(r4), 'conta inválida: não abre nada')

  // EBANX por link comum (como a Meta faz desde 14/12/2026)
  queue = [{ id: 'f', account_id: D, account_name: 'Conta D', client_name: 'Cliente F', amount: 300 }]
  await reset(); mode = 'anchor'; pendingAmount = 0
  await tick(); await waitCap(3)
  log(captured.length === 3 && captured[2].code === pix('E300') && captured[2].amount === 300 && created.length === 1, `EBANX por link <a target=_blank>: lê o endereço e guarda o código (${captured.length} guardados, ${created.length} criados)`)

  // Pix criado sem nada na tela: recarrega e lê em "Fundos pré-pagos pendentes", sem criar outro
  await reset(); mode = 'silent'; pendingAmount = 0
  const r6 = await tick(); await waitCap(4, 30000)
  log(captured.length === 4 && captured[3].code === pix('E300') && created.length === 2, `nada depois do "Avançar": recarrega e lê o Pix pendente (1 só criado) — ${r6.split('\n').pop()}`)

  // Já há um Pix pendente do mesmo valor: usa esse, NÃO cria outro
  await reset(); mode = 'anchor'; pendingAmount = 300
  const r7 = await tick(); await waitCap(5, 30000)
  log(captured.length === 5 && created.length === 2 && /nenhum Pix novo/.test(r7), `Pix pendente do mesmo valor: reaproveita, nenhum criado — ${r7.split('\n').pop()}`)

  // Pendente nos dados da página (como a Meta real): lê sem abrir menu
  await reset(); mode = 'anchor'; pendingAmount = 300; pendingVia = 'data'
  const r8 = await tick(); await waitCap(6, 30000)
  log(captured.length === 6 && captured[5].code === pix('E300') && created.length === 2 && /nenhum Pix novo/.test(r8), `Pix pendente nos dados da página: reaproveita sem menu — ${r8.split('\n').pop()}`)
  pendingVia = 'menu'

  // Pendente de OUTRO valor: não serve, cria o do valor pedido
  await reset(); mode = 'anchor'; pendingAmount = 250
  await tick(); await waitCap(7)
  log(captured.length === 7 && captured[6].amount === 300 && created.length === 3, 'pendente de outro valor: ignora e gera o do valor pedido')

  // Meta lenta (15/12/2026): o Pix criado só aparece nos pendentes no 3º carregamento → recarrega e lê, sem criar outro
  await reset(); mode = 'silent'; pendingAmount = 0; delayLoads = 2
  const r9 = await tick(); await waitCap(8, 30000)
  log(captured.length === 8 && captured[7].code === pix('E300') && created.length === 4, `Pix aparece só depois de recarregar 2 vezes: lê (1 só criado) — ${r9.split('\n').pop()}`)

  // Meta não mostra o Pix nem depois de várias recargas → avisa, e nas próximas rodadas SÓ procura (nunca cria outro)
  await reset(); mode = 'silent'; pendingAmount = 0; delayLoads = 99
  const r10 = await tick()
  log(created.length === 5 && /Pode ter gerado/.test(r10) && captured.length === 8, `Pix não aparece: desiste sem criar outro — ${r10.split('\n').pop()}`)
  await reset(true)
  const r11 = await tick()
  log(created.length === 5 && /anterior ainda não aparece/.test(r11), `próxima rodada só procura (nenhum criado) — ${r11.split('\n').pop()}`)
  await reset(true); hideLoads = 0
  const r12 = await tick(); await waitCap(9, 30000)
  log(captured.length === 9 && created.length === 5 && /nenhum Pix novo/.test(r12), `quando aparece, lê o mesmo Pix (nenhum criado) — ${r12.split('\n').pop()}`)

  }

  // Pix pendente cujo link é pay.dlocal.com (16/12/2026): a extensão roda lá e lê o código do campo, sem criar outro
  await reset(); mode = 'anchor'; pendingAmount = 110; pendingVia = 'data'; pendingHost = 'dlocal'; delayLoads = 0; hideLoads = 0
  queue = [{ id: 'g', account_id: D, account_name: 'Conta D', client_name: 'Cliente G', amount: 110 }]
  let c0 = captured.length, k0 = created.length
  const r13 = await tick(); await waitCap(c0 + 1, 40000)
  log(captured.length === c0 + 1 && captured[c0].code === pix('L110') && captured[c0].amount === 110 && created.length === k0 && /nenhum Pix novo/.test(r13), `pendente em pay.dlocal.com: lê o código (nenhum criado) — ${r13.split('\n').pop()}`)

  // O pendente é um código JÁ usado em outro abastecimento (cliente não pagou aquele): marca, não insiste, e gera um Pix novo
  usedCodes.add(pix('L110'))
  queue = [{ id: 'h', account_id: D, account_name: 'Conta D', client_name: 'Cliente H', amount: 110 }]
  await reset(); c0 = captured.length; k0 = created.length
  await tick(); await new Promise((ok) => setTimeout(ok, 8000))
  const st = await sw.evaluate(() => chrome.storage.local.get(['usedPay', 'retryAt', 'reported']))
  log(captured.length === c0 && Object.keys(st.usedPay || {}).some((k) => k.includes('pay.dlocal.com')) && st.retryAt.h - Date.now() < 40_000 && st.reported.h, 'código já usado: marca o link, avisa e tenta de novo em 30 s')
  await reset(); pendingHost = 'dlocal'
  const r15 = await tick(); await waitCap(c0 + 1, 60000)
  log(captured.length === c0 + 1 && captured[c0].code === pix('E110') && created.length === k0 + 1, `próxima rodada ignora o pendente usado e gera um Pix novo (${created.length - k0} criado) — ${r15.split('\n').pop()}`)

  // Pix morto na lista ("Data de vencimento indisponível", visto em 16/12/2026): ignora e gera um novo
  queue = [{ id: 'i', account_id: D, account_name: 'Conta D', client_name: 'Cliente I', amount: 110 }]
  await reset(); usedCodes.clear(); pendingAmount = 0; deadAmount = 110; pendingVia = 'menu'; pendingHost = 'ebanx'; mode = 'anchor'
  c0 = captured.length; k0 = created.length
  const r16 = await tick(); await waitCap(c0 + 1, 60000)
  log(captured.length === c0 + 1 && captured[c0].code === pix('E110') && created.length === k0 + 1, `pendente "vencimento indisponível": ignora e gera um Pix novo — ${r16.split('\n').pop()}`)
  deadAmount = 0

  // Pendente antigo cuja tela não mostra o código em 4 min: descarta o link, sem "pode ter gerado", e tenta em 30 s
  await sw.evaluate(() => chrome.storage.local.set({ pending: { 999: { id: 'j', account_id: '1', amount: 110, client_name: 'J', at: Date.now() - 5 * 60_000, close: true, url: 'facebook.dlocal.com/fb-payments?x=1', reuse: true } }, maybe: {} }))
  await tick()
  const sj = await sw.evaluate(() => chrome.storage.local.get(['maybe', 'usedPay', 'retryAt']))
  log(!sj.maybe.j && sj.usedPay['facebook.dlocal.com/fb-payments?x=1'] && sj.retryAt.j - Date.now() < 40_000, 'pendente antigo que não abriu: descarta o link e tenta de novo em 30 s (não fica só procurando)')
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 300)}`)
} finally {
  await ctx.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
