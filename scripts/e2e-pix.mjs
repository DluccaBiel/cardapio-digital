// E2E LOCAL do Abastecimento PIX: Supabase local + hub :3100 + WhatsApp FALSO (:4592). Nada sai de verdade.
// Hub com EVOLUTION_API_URL=http://127.0.0.1:4592 EVOLUTION_API_KEY=x. No Windows, o next/og não roda: teste com um card simples.
import { chromium } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const HUB = 'http://localhost:3100'
const { LOCAL_API_URL: SB, LOCAL_ANON_KEY: ANON, LOCAL_SERVICE_ROLE_KEY: SR, OUT } = process.env
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(SB ?? '')) throw new Error('somente Supabase LOCAL')
const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = 'undercut-demo'
let pass = 0, fail = 0
const log = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`) }
const sent = []
let breakNext = false
const wa = createServer((req, res) => {
  let b = ''
  req.on('data', (d) => (b += d))
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url.includes('connectionState')) return res.end('{"instance":{"state":"open"}}')
    if (req.url.includes('/message/')) {
      if (breakNext) { breakNext = false; res.statusCode = 500; return res.end('{"message":"caiu"}') }
      sent.push({ kind: req.url.includes('sendMedia') ? 'img' : 'txt', ...JSON.parse(b) })
    }
    res.end('{}')
  })
})
await new Promise((r) => wa.listen(4592, '127.0.0.1', r))
const H = { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }
const rest = (p, i = {}) => fetch(`${SB}/rest/v1/${p}`, { ...i, headers: { ...H, ...i.headers } })
const ins = async (t, r) => { const x = await rest(t, { method: 'POST', body: JSON.stringify(r) }); const j = await x.json(); if (!x.ok) throw new Error(`${t} ${JSON.stringify(j)}`); return j[0] }
const get = async (p) => (await rest(p)).json()
const crc = (s) => { let c = 0xffff; for (const ch of s) { c ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff } return c.toString(16).toUpperCase().padStart(4, '0') }
const f = (id, v) => id + String(v.length).padStart(2, '0') + v
const pix = (n, m = 'Facebook Servicos Online') => { const s = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('25', `pix.teste/qr/${n}`)) + f('52', '0000') + f('53', '986') + f('58', 'BR') + f('59', m) + f('60', 'SAO PAULO') + f('62', f('05', '***')) + '6304'; return s + crc(s) }
const email = `e2e-pix-${Date.now()}@undercut-demo.example`, password = randomBytes(14).toString('base64url')
const mkUser = async (e) => (await fetch(`${SB}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email: e, password, email_confirm: true }) })).json()
const user = await mkUser(email), editor = await mkUser('ed-' + email)
await ins('members', { workspace_id: WS_ID, user_id: user.id, role: 'owner' })
await ins('members', { workspace_id: WS_ID, user_id: editor.id, role: 'editor' })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]))
const made = []
const login = (mail) => fetch(`${HUB}/api/v1/extension-auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: mail, password, device_id: 'pix-e2e-0001', extension: 'undercut-pix' }) })
try {
  for (const [n, i] of [['Ana', 1], ['Bia', 2], ['Caio', 3]]) {
    const c = await ins('clients', { workspace_id: WS_ID, name: `Pix ${n} E2E` })
    const a = await ins('ad_accounts', { workspace_id: WS_ID, client_id: c.id, platform: 'meta', external_account_id: `act_8800000000000${i}`, name: `Conta ${n}`, is_watched: true, funding_kind: 'pix', account_type: 'prepaid', balance: i === 3 ? 500 : 20, spend_7d: 140, last_synced_at: new Date().toISOString() })
    await ins('whatsapp_groups', { workspace_id: WS_ID, jid: `55${i}@g.us`, name: `Grupo ${n}` })
    await ins('report_targets', { workspace_id: WS_ID, ad_account_id: a.id, group_jid: `55${i}@g.us`, group_name: `Grupo ${n}` })
    made.push({ c, a, n, jid: `55${i}@g.us`, ext: `8800000000000${i}` })
  }
  await ins('whatsapp_groups', { workspace_id: WS_ID, jid: '999@g.us', name: 'Eu' })
  const [ana, bia, caio] = made

  log((await login('ed-' + email)).status === 403, 'editor não entra na extensão do Pix')
  const key = (await (await login(email)).json()).data.key
  const api = (p, body) => fetch(`${HUB}/api/v1/pix/${p}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const cap = async (b) => { const r = await api('capture', b); return { s: r.status, m: (await r.json())?.error?.message } }

  await page.goto(`${HUB}/login`)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', password)
  await page.route((u) => u.pathname === '/', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }))
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname !== '/login', { timeout: 90000 })
  await page.goto(`${HUB}/a/${WS}/sdr`)
  await page.waitForURL(/abastecimento-pix/, { timeout: 90000 })
  log(true, 'SDR leva para Abastecimento PIX')
  log(await page.locator('table').getByLabel('Pedir Pix de Pix Ana E2E').isChecked() && !(await page.locator('table').getByLabel('Pedir Pix de Pix Caio E2E').isChecked()), 'saldo baixo vem marcado; saldo bom não')
  log((await page.locator('table').getByLabel('Valor de Pix Ana E2E').inputValue()) === '120,00', 'valor completa 7 dias')
  await page.locator('table').getByLabel('Valor de Pix Bia E2E').fill('60,00')
  await page.getByRole('button', { name: /^Pedir Pix de 2/ }).click()
  await page.getByText('2 pedido(s) criado(s)').waitFor({ timeout: 60000 })
  const q = (await (await api('queue')).json()).data
  log(q.length === 2 && q.find((x) => x.account_id === bia.ext)?.amount === 60, 'extensão recebe a fila com valor editado')
  log(sent.length === 0, 'pedir não envia nada')

  log((await cap({ account_id: ana.ext, amount: 60, code: pix('a') })).s === 409, 'valor diferente do pedido é recusado')
  log((await cap({ account_id: ana.ext, amount: 120, code: pix('a', 'Golpista') })).s === 409, 'recebedor que não é o Facebook é recusado')
  log((await cap({ account_id: '99999999999999', amount: 120, code: pix('a') })).s === 409, 'conta desconhecida é recusada')
  log((await cap({ account_id: ana.ext, amount: 120, code: pix('a') })).s === 201, 'Pix certo entra na conta certa')
  log((await cap({ account_id: bia.ext, amount: 60, code: pix('a') })).s === 409, 'o mesmo código não serve para outro cliente')
  log((await cap({ account_id: bia.ext, amount: 60, code: pix('b') })).s === 201, 'cada cliente com o próprio Pix')
  log((await cap({ account_id: ana.ext, amount: 120, code: pix('z') })).s === 409, 'segundo Pix na mesma conta é recusado')
  log(sent.length === 0, 'receber não envia nada sem OK')

  await page.reload()
  await page.getByText('Conferir e enviar (2)').waitFor({ timeout: 60000 })
  if (OUT) await page.screenshot({ path: `${OUT}/pix.png`, fullPage: true })
  // Alguém troca o grupo da Bia depois que o Pix chegou.
  await rest(`report_targets?ad_account_id=eq.${bia.a.id}`, { method: 'PATCH', body: JSON.stringify({ group_jid: ana.jid }) })
  await page.getByRole('button', { name: /Conferir e enviar 2/ }).click()
  if (OUT) await page.screenshot({ path: `${OUT}/pix-ok.png` })
  await page.getByRole('button', { name: /^OK, enviar 2/ }).click()
  await page.getByText(/liberado\(s\)/).waitFor({ timeout: 60000 })
  await page.waitForTimeout(3000)
  log(sent.length === 0, 'grupo trocado para o de outro cliente: os dois são bloqueados')
  await rest(`report_targets?ad_account_id=eq.${bia.a.id}`, { method: 'PATCH', body: JSON.stringify({ group_jid: bia.jid }) })
  await page.reload()
  await page.getByRole('button', { name: /Conferir e enviar 2/ }).click()
  await page.getByRole('button', { name: /^OK, enviar 2/ }).click()
  await page.getByText('2 liberado(s)').waitFor({ timeout: 60000 })
  for (let i = 0; i < 90 && sent.length < 4; i++) await page.waitForTimeout(1000)
  const of = (j) => sent.filter((x) => x.number === j)
  log(of(ana.jid).length === 2 && of(ana.jid)[0].caption === pix('a') && of(bia.jid)[0]?.caption === pix('b') && sent.length === 4, 'cada Pix foi uma vez para o grupo certo')
  log(/^(Bom dia|Boa tarde|Boa noite) Time, segue nosso abastecimento de PIX 🚀$/.test(of(ana.jid)[1]?.text ?? ''), 'mensagem com a saudação certa')

  // Falha no meio: não reenvia sozinho.
  log((await cap({ account_id: caio.ext, amount: 80, code: pix('c') })).s === 201, 'Pix gerado sem pedido também espera o OK')
  await page.reload()
  await page.getByText('Conferir e enviar (1)').waitFor({ timeout: 60000 })
  breakNext = true
  await page.getByRole('button', { name: /Conferir e enviar 1/ }).click()
  await page.getByRole('button', { name: /^OK, enviar 1/ }).click()
  await page.getByText('Não enviados (1)').waitFor({ timeout: 90000 })
  await page.waitForTimeout(25000)
  log(of(caio.jid).length === 0, 'falha não reenvia sozinha')
  await page.getByRole('button', { name: 'Conferir de novo' }).click()
  await page.getByText('Conferir e enviar (1)').waitFor({ timeout: 60000 })
  await page.locator('#prontos li', { hasText: 'Pix Caio E2E' }).first().getByRole('button', { name: 'Cancelar' }).click()
  await page.getByText('Conferir e enviar (0)').waitFor({ timeout: 60000 })

  // Diário
  await page.locator('tr', { hasText: 'Pix Caio E2E' }).getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Pedir todos os dias').check()
  await page.getByLabel('Valor de cada dia em R$').fill('35,50')
  await page.getByRole('button', { name: 'Salvar regra' }).click()
  await page.getByText('Esperando o Pix da Meta (1)').waitFor({ timeout: 60000 })
  await page.reload()
  await page.reload()
  const d = await get(`pix_topups?ad_account_id=eq.${caio.a.id}&origin=eq.diario`)
  log(d.length === 1 && Number(d[0].amount) === 35.5, 'diário cria um pedido por dia')
  await page.getByLabel('Valor do pedido').fill('40,00')
  await page.getByRole('button', { name: 'Salvar', exact: true }).first().click()
  await page.getByText('Valor alterado.').waitFor({ timeout: 60000 })
  log(await page.getByText('Assistente').isVisible() && (await page.locator('#meta').getByText(/Extensão (gerando|parada)/).count()) > 0, 'assistente e status da extensão na tela')

  // Sem computador: gera "pelo celular" e cola. Conta e valor vêm do pedido.
  await page.getByRole('button', { name: 'Gerar pelo celular' }).click()
  await page.getByText(/Conta 8800+3 · R\$\s?40,00/).waitFor({ timeout: 30000 })
  log(true, 'celular: modal usa o valor ATUAL do pedido')
  log((await page.getByRole('link', { name: /Abrir a cobrança/ }).getAttribute('href')).includes(`asset_id=${caio.ext}`), 'celular: link abre a cobrança da conta certa')
  await page.getByLabel('Código Pix').fill(pix('a'))
  await page.getByRole('button', { name: /^Guardar Pix de/ }).click()
  await page.getByText(/já foi usado|Este código/).first().waitFor({ timeout: 60000 })
  log(true, 'celular: código de outro cliente é recusado')
  await page.getByLabel('Código Pix').fill(pix('d'))
  await page.getByRole('button', { name: /^Guardar Pix de/ }).click()
  await page.getByText(/Pix de Pix Caio E2E guardado/).waitFor({ timeout: 60000 })
  await page.getByText('Conferir e enviar (1)').waitFor({ timeout: 60000 })
  log((await get(`pix_topups?ad_account_id=eq.${caio.a.id}&status=eq.recebido`)).some((t) => Number(t.amount) === 40 && t.captured_via === 'colado'), 'celular: Pix guardado no pedido certo, sem enviar')
  log(sent.length === 4, 'celular: nada enviado sem o OK')
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() })
  const m = await phone.newPage()
  await m.goto(`${HUB}/a/${WS}/abastecimento-pix`)
  await m.getByText('Conferir e enviar (1)').waitFor({ timeout: 60000 })
  log(!(await m.locator('table').isVisible()) && (await m.getByRole('button', { name: /^Conferir e enviar 1/ }).isVisible()) && (await m.evaluate(() => document.documentElement.scrollWidth <= 392)), 'celular: cartões no lugar da tabela, botão fixo embaixo e sem rolagem para o lado')
  if (OUT) await m.screenshot({ path: `${OUT}/pix-celular.png`, fullPage: true })
  await phone.close()
  await page.locator('#prontos li', { hasText: 'Pix Caio E2E' }).first().getByRole('button', { name: 'Cancelar' }).click()
  await page.getByText('Conferir e enviar (0)').waitFor({ timeout: 60000 })

  await page.locator('summary', { hasText: 'Mensagem e teste' }).click()

  // Teste no grupo "Eu"
  await page.locator('select').last().selectOption({ label: 'Eu' })
  log((await page.locator('select').last().locator('option').allTextContents()).every((t) => !/Grupo (Ana|Bia|Caio)/.test(t)), 'grupo de cliente não aparece como teste')
  await page.getByRole('button', { name: 'Salvar', exact: true }).last().click()
  await page.getByText('Salvo.').waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
  const n = sent.length
  await page.getByRole('button', { name: /Enviar teste/ }).click()
  await page.getByText(/Teste enviado/).waitFor({ timeout: 60000 })
  log(sent.length === n + 2 && sent.slice(n).every((x) => x.number === '999@g.us') && sent[n].caption === 'TESTE - NÃO PAGAR', 'teste vai só para "Eu" e sem Pix real')

  // RLS direto
  const jwt = (await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).access_token
  const U = { apikey: ANON, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }
  log(!(await fetch(`${SB}/rest/v1/pix_topups?id=eq.${d[0].id}`, { method: 'PATCH', headers: U, body: '{"status":"agendado"}' })).ok, 'RLS: nem o dono altera direto no banco')
  const jwt2 = (await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ed-' + email, password }) })).json()).access_token
  log((await (await fetch(`${SB}/rest/v1/pix_topups?select=id`, { headers: { ...U, Authorization: `Bearer ${jwt2}` } })).json()).length === 0, 'RLS: editor não vê abastecimentos')

  await page.goto(`${HUB}/a/${WS}/visao-geral`)
  await page.locator('.uc-lamp').first().waitFor({ timeout: 60000 })
  log(/D7141F/.test(await page.getByRole('button', { name: '30 dias', exact: true }).first().getAttribute('class')), 'Visão geral abre em 30 dias')
  log((await page.locator('.uc-lamp-blink').first().evaluate((e) => getComputedStyle(e).animationName).catch(() => '')) === 'uc-lamp-blink', 'luz vermelha pisca')
  if (OUT) await page.screenshot({ path: `${OUT}/visao.png` })
  log(errors.length === 0, `sem erros de JavaScript ${errors.slice(0, 2).join(' | ')}`)
} catch (e) {
  log(false, `interrompido: ${String(e?.message ?? e).slice(0, 400)}`)
  if (OUT) await page.screenshot({ path: `${OUT}/erro.png`, fullPage: true }).catch(() => {})
} finally {
  for (const m of made) { await rest(`ad_accounts?id=eq.${m.a.id}`, { method: 'DELETE' }); await rest(`clients?id=eq.${m.c.id}`, { method: 'DELETE' }); await rest(`whatsapp_groups?jid=eq.${m.jid}`, { method: 'DELETE' }) }
  await rest('whatsapp_groups?jid=eq.999@g.us', { method: 'DELETE' })
  await rest(`pix_config?workspace_id=eq.${WS_ID}`, { method: 'DELETE' })
  for (const u of [user, editor]) await fetch(`${SB}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: H })
  await browser.close()
  wa.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
