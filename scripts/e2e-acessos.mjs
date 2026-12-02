// E2E LOCAL: acessos criados pelo ADM (workspace próprio, só ver/editar, bloqueio) + painel do cliente por link.
// Mesmos pré-requisitos do e2e-meta.mjs (Supabase local + hub :3100 com Meta simulada) e META_TOKEN_KEY no ambiente.
// Limpa o que cria. node scripts/e2e-acessos.mjs
import { createCipheriv } from 'node:crypto'
import { chromium } from '@playwright/test'
import { createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const HUB = 'http://localhost:3100'
const SB = process.env.LOCAL_API_URL
const ANON = process.env.LOCAL_ANON_KEY
const SR = process.env.LOCAL_SERVICE_ROLE_KEY
const OUT = process.env.OUT
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(SB ?? '')) throw new Error('somente Supabase LOCAL')

const APP_ID = '123456789012'
const APP_SECRET = 'e2e-app-secret'
const LONG = `EAAE2E${randomBytes(12).toString('hex')}`
const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = 'undercut-demo'

let pass = 0
let fail = 0
const log = (ok, m) => {
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${m}`)
}

// ---------------------------------------------------------------------------
// Simulador da Meta
// ---------------------------------------------------------------------------
const calls = []
const live = { C1: 'ACTIVE' } // status "ao vivo" da campanha C1 (o teste pausa no meio)
const days = (since, until) => {
  const out = []
  for (let d = new Date(`${since}T12:00:00Z`); d <= new Date(`${until}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}
const ACCOUNTS = {
  '111111111111': [
    { id: 'act_9001', name: 'Pizzaria do Ze (Demo)', currency: 'BRL', account_status: 1, is_prepay_account: true, balance: '0', amount_spent: '250000', timezone_name: 'America/Sao_Paulo', business: { id: '111111111111', name: 'BM Teste A' }, funding_source_details: { display_string: 'Saldo disponível (R$ 700,00 BRL)' }, insights: { data: [{ spend: '1600.00' }] } },
    { id: 'act_9002', name: 'Conta Pos-paga E2E', currency: 'BRL', account_status: 1, is_prepay_account: false, balance: '15000', amount_spent: '90000', timezone_name: 'America/Sao_Paulo', business: { id: '111111111111', name: 'BM Teste A' }, insights: { data: [{ spend: '300.00' }] } },
  ],
  '222222222222': [{ id: 'act_9003', name: 'Conta Desativada E2E', currency: 'BRL', account_status: 2, is_prepay_account: true, balance: '0', amount_spent: '0', business: { id: '222222222222', name: 'BM Teste B' } }],
}

const mock = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4590')
  const q = url.searchParams
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  const path = url.pathname.replace(/^\/v\d+\.\d+/, '')
  calls.push(path)

  if (path === '/dialog/oauth') {
    const scopes = (q.get('scope') ?? '').split(',')
    if (q.get('client_id') !== APP_ID || !scopes.includes('ads_read') || !scopes.includes('business_management')) return send(400, { error: { message: 'dialog inválido' } })
    const back = new URL(q.get('redirect_uri'))
    back.searchParams.set('code', 'E2E_CODE')
    back.searchParams.set('state', q.get('state'))
    res.writeHead(302, { Location: back.toString() })
    return res.end()
  }
  if (path === '/oauth/access_token') {
    if (q.get('client_id') !== APP_ID || q.get('client_secret') !== APP_SECRET) return send(400, { error: { code: 1, message: 'app inválido' } })
    if (q.get('code') === 'E2E_CODE' && q.get('redirect_uri')?.endsWith('/api/meta/oauth/callback')) return send(200, { access_token: 'SHORT_E2E' })
    if (q.get('grant_type') === 'fb_exchange_token' && q.get('fb_exchange_token') === 'SHORT_E2E') return send(200, { access_token: LONG, expires_in: 5184000 })
    return send(400, { error: { code: 100, message: 'troca inválida' } })
  }

  // Demais chamadas: token longo + appsecret_proof válido (igual à Meta com "Exigir appsecret_proof")
  const proof = createHmac('sha256', APP_SECRET).update(LONG).digest('hex')
  if (q.get('access_token') !== LONG) return send(400, { error: { code: 190, message: 'token inválido' } })
  if (q.get('appsecret_proof') !== proof) return send(400, { error: { code: 100, message: 'appsecret_proof inválido' } })

  if (path === '/me') return send(200, { id: '1000001', name: 'Usuário Teste E2E' })
  if (path === '/me/permissions') return send(200, { data: [{ permission: 'ads_read', status: 'granted' }, { permission: 'business_management', status: 'granted' }] })
  if (path === '/me/businesses') return send(200, { data: [{ id: '111111111111', name: 'BM Teste A' }, { id: '222222222222', name: 'BM Teste B' }] })

  let m = /^\/(\d+)\/(owned_ad_accounts|client_ad_accounts)$/.exec(path)
  if (m) return send(200, { data: m[2] === 'owned_ad_accounts' ? ACCOUNTS[m[1]] ?? [] : [] })

  m = /^\/(act_\d+)\/insights$/.exec(path)
  if (m) {
    const range = JSON.parse(q.get('time_range') ?? '{}')
    const list = days(range.since, range.until)
    // Por dia: gasto 100, 3000 impressões, 50 cliques no link, 10 carrinhos, 4 compras (R$ 400)
    const dayRow = (n) => ({
      spend: String(100 * n), reach: String(1000 * n), impressions: String(3000 * n), clicks: String(60 * n), inline_link_clicks: String(50 * n),
      actions: [{ action_type: 'omni_purchase', value: String(4 * n) }, { action_type: 'purchase', value: String(4 * n) }, { action_type: 'omni_add_to_cart', value: String(10 * n) }, { action_type: 'link_click', value: String(50 * n) }],
      action_values: [{ action_type: 'omni_purchase', value: String(400 * n) }, { action_type: 'purchase', value: String(400 * n) }],
    })
    if (q.get('time_increment') === '1') return send(200, { data: list.map((d) => ({ date_start: d, date_stop: d, ...dayRow(1) })) })
    if (q.get('level') === 'campaign') {
      // Vendas com pixel (entra no ROAS) + tráfego sem compra (fica de fora do ROAS de vendas).
      const n = list.length
      return send(200, { data: [
        { campaign_id: 'C1', objective: 'OUTCOME_SALES', spend: String(100 * n), actions: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: String(4 * n) }], action_values: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: String(400 * n) }] },
        { campaign_id: 'C9', objective: 'OUTCOME_TRAFFIC', spend: String(50 * n), actions: [{ action_type: 'link_click', value: String(80 * n) }] },
      ] })
    }
    if (q.get('level') === 'ad') {
      const ad = (id, name, spend, purchases) => ({ ad_id: id, ad_name: name, spend: String(spend), impressions: String(spend * 30), inline_link_clicks: String(spend / 2), actions: [{ action_type: 'omni_purchase', value: String(purchases) }, { action_type: 'omni_add_to_cart', value: String(purchases * 2) }], action_values: [{ action_type: 'omni_purchase', value: String(purchases * 100) }] })
      return send(200, { data: [ad('A1', 'Criativo Pizza Calabresa', 300, 9), ad('A2', 'Criativo Combo Família', 250, 14), ad('A3', 'Criativo Sobremesa', 150, 3)] })
    }
    return send(200, { data: [dayRow(list.length)] })
  }
  m = /^\/(act_\d+)\/campaigns$/.exec(path)
  if (m) {
    return send(200, { data: [
      { id: 'C1', name: 'Campanha Vendas Pizza', effective_status: live.C1, daily_budget: '5000', objective: 'OUTCOME_SALES', start_time: '2026-10-01T00:00:00-0300' },
      { id: 'C2', name: 'Campanha Antiga', effective_status: 'PAUSED', lifetime_budget: '90000', objective: 'OUTCOME_SALES' },
    ] })
  }
  m = /^\/(act_\d+)\/adsets$/.exec(path)
  if (m) {
    return send(200, { data: [
      { id: 'S1', name: 'Conjunto Aberto', campaign_id: 'C1', effective_status: 'ACTIVE', end_time: '2026-12-20T23:59:00-0300', updated_time: '2026-11-15T10:00:00-0300' },
      { id: 'S2', name: 'Conjunto Remarketing', campaign_id: 'C1', effective_status: 'ACTIVE', daily_budget: '2000', updated_time: '2026-11-14T10:00:00-0300' },
      { id: 'S3', name: 'Conjunto Antigo', campaign_id: 'C2', effective_status: 'PAUSED', end_time: '2027-01-30T23:59:00-0300', updated_time: '2026-11-16T09:30:00-0300' },
    ] })
  }
  m = /^\/(act_\d+)\/ads$/.exec(path)
  if (m) {
    return send(200, { data: [
      { id: 'A1', name: 'Criativo Pizza Calabresa', adset_id: 'S1', campaign_id: 'C1', effective_status: 'ACTIVE', creative: { thumbnail_url: 'https://scontent.fbcdn.net/e2e/calabresa.png' } },
      { id: 'A2', name: 'Criativo Combo Família', adset_id: 'S2', campaign_id: 'C1', effective_status: 'ACTIVE', creative: { thumbnail_url: 'https://evil.example/x.png' } },
      { id: 'A3', name: 'Criativo Sobremesa', adset_id: 'S3', campaign_id: 'C2', effective_status: 'PAUSED' },
    ] })
  }
  return send(404, { error: { code: 803, message: `rota não simulada: ${path}` } })
})
await new Promise((r) => mock.listen(4590, '127.0.0.1', r))

// ---------------------------------------------------------------------------
// Usuário descartável (owner do workspace demo) no Supabase LOCAL
// ---------------------------------------------------------------------------
const H = { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' }
const rest = (p, init = {}) => fetch(`${SB}/rest/v1/${p}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } })
const email = `e2e-meta-${Date.now()}@undercut-demo.example`
const password = randomBytes(18).toString('base64url')
const user = await (await fetch(`${SB}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true }) })).json()
await rest('members', { method: 'POST', body: JSON.stringify({ workspace_id: WS_ID, user_id: user.id, role: 'owner' }) })

const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 950 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message.split(/\r?\n/)[0]))
const shot = (n) => (OUT ? page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true }) : Promise.resolve())
// Miniaturas "da Meta" (fbcdn) servidas localmente: o teste nunca toca a internet.
const thumbs = []
await page.route('https://*.fbcdn.net/**', (route) => {
  thumbs.push(route.request().url())
  route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') })
})
await page.route('https://evil.example/**', (route) => {
  thumbs.push(route.request().url())
  route.abort()
})

const ins = async (t, row) => {
  const r = await rest(t, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) })
  const j = await r.json()
  if (!r.ok) throw new Error(`${t}: ${JSON.stringify(j)}`)
  return j[0]
}
const get = async (p) => (await rest(p)).json()
const enc = (plain) => {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', Buffer.from(process.env.META_TOKEN_KEY, 'base64'), iv)
  const d = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), d].map((b) => b.toString('base64')).join('.')
}
const made = { clients: [], users: [user.id], ws: [] }
const signIn = async (mail, pass) => (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: mail, password: pass }) })).json()
const asUser = (jwt) => (p, init = {}) => fetch(`${SB}/rest/v1/${p}`, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) } })
let conn
try {
  // Cenário: dois clientes do ADM, cada um com uma conta, e a conexão da Meta do ADM.
  conn = await ins('meta_connections', { workspace_id: WS_ID, fb_user_id: '1000001', fb_user_name: 'E2E', status: 'active', connected_by: user.id })
  await ins('meta_connection_tokens', { workspace_id: WS_ID, connection_id: conn.id, token_ciphertext: enc(LONG) })
  const biz = await ins('meta_businesses', { workspace_id: WS_ID, connection_id: conn.id, business_id: '111111111111', name: 'BM Teste A', enabled: true })
  const cA = await ins('clients', { workspace_id: WS_ID, name: 'Cliente Liberado E2E' })
  const cB = await ins('clients', { workspace_id: WS_ID, name: 'Cliente Secreto E2E' })
  made.clients.push(cA.id, cB.id)
  await ins('ad_accounts', { workspace_id: WS_ID, client_id: cA.id, platform: 'meta', external_account_id: 'act_77001', name: 'Conta A', is_watched: true, meta_business_id: biz.id })
  await ins('ad_accounts', { workspace_id: WS_ID, client_id: cB.id, platform: 'meta', external_account_id: 'act_77002', name: 'Conta B', is_watched: true, meta_business_id: biz.id })

  await page.goto(`${HUB}/login`)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', password)
  await page.route((u) => u.pathname === '/', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' })) // a home não faz parte deste teste
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname !== '/login', { timeout: 90000 })

  // ---------- Painel do cliente ----------
  await page.goto(`${HUB}/a/${WS}/clientes/${cA.id}`)
  await page.getByRole('button', { name: 'Link do cliente' }).click()
  const url = await page.getByRole('textbox', { name: 'Link do painel' }).inputValue()
  const path = new URL(url).pathname
  log(/^\/painel\/[0-9a-f]{32}\.[A-Za-z0-9_-]{32}$/.test(path), 'ADM pega o link do cliente')
  const anon = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  anon.on('pageerror', (e) => errors.push(e.message.split(/\r?\n/)[0]))
  await anon.route('https://*.fbcdn.net/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') }))
  await anon.goto(HUB + path)
  await anon.getByText('Próximos passos').waitFor({ timeout: 60000 })
  let txt = await anon.locator('body').innerText()
  log(/R\$\s700,00/.test(txt) && /R\$\s2\.800,00/.test(txt), 'sem login: números reais (simulados) dos 7 dias')
  log(txt.includes('Criativo Combo Família') && txt.indexOf('Criativo Combo Família') < txt.indexOf('Criativo Sobremesa'), 'melhores criativos em ordem')
  log(!/Secreto|Saldo|act_/.test(txt), 'painel não mostra outro cliente, saldo nem id da conta')
  if (OUT) await anon.screenshot({ path: `${OUT}/painel-desktop.png`, fullPage: true })
  await anon.fill('input[aria-label="Data inicial"]', '2026-11-01')
  await anon.fill('input[aria-label="Data final"]', '2026-11-03')
  await anon.getByRole('button', { name: 'Ver período' }).click()
  await anon.getByText('01/11/2026 a 03/11/2026').waitFor({ timeout: 60000 })
  log(/R\$\s300,00/.test(await anon.locator('body').innerText()), 'cliente troca a data e os números mudam')
  await anon.goto(`${HUB}${path}?de=2026-11-09&ate=2026-11-01`)
  log((await anon.locator('body').innerText()).includes('não é válido'), 'período invertido é avisado')
  await anon.setViewportSize({ width: 390, height: 844 })
  await anon.goto(HUB + path)
  await anon.getByText('Próximos passos').waitFor()
  log(await anon.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'painel cabe no celular')
  if (OUT) await anon.screenshot({ path: `${OUT}/painel-celular.png`, fullPage: true })
  log((await anon.goto(HUB + path.slice(0, -1) + (path.endsWith('A') ? 'B' : 'A'))).status() === 404, 'link adulterado não abre')
  await page.getByRole('button', { name: 'Cancelar link' }).click()
  await page.getByRole('button', { name: /Confirmar: cancelar/ }).click()
  await page.getByText('Link cancelado').waitFor()
  log((await anon.goto(HUB + path)).status() === 404, 'link cancelado para de abrir')

  // ---------- Acesso "só ver" ----------
  const create = async (label, edit, menus) => {
    await page.goto(`${HUB}/a/${WS}/configuracoes?tab=acessos`)
    await page.getByRole('button', { name: 'Novo acesso', exact: true }).click()
    await page.getByLabel('Nome da pessoa ou empresa').fill(label)
    await page.getByLabel(edit ? /Ver e editar/ : /Só ver/).check()
    for (const m of ['Contas de anúncio', 'Agenda', 'Relatórios', 'Extensões']) await page.getByLabel(m, { exact: true }).setChecked(menus.includes(m))
    await page.getByLabel('Cliente Liberado E2E').check()
    if (OUT) await page.screenshot({ path: `${OUT}/novo-acesso.png` })
    await page.getByRole('button', { name: 'Criar e gerar link' }).click()
    const v = await page.getByRole('textbox', { name: 'Link de acesso' }).inputValue({ timeout: 60000 })
    return new URL(v).pathname
  }
  const accept = async (p, mail, pass) => {
    const pg = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await pg.goto(HUB + p)
    await pg.fill('#email', mail)
    await pg.fill('#password', pass)
    await pg.fill('#confirm', pass)
    await pg.keyboard.press('Enter')
    await pg.waitForURL(/\/a\/.*visao-geral/, { timeout: 90000 })
    return pg
  }
  const vMail = `e2e-ver-${Date.now()}@undercut-demo.example`
  const vPass = randomBytes(12).toString('base64url')
  const p1 = await create('Pessoa Ver E2E', false, [])
  const v = await accept(p1, vMail, vPass)
  const vSlug = v.url().match(/\/a\/([^/]+)/)[1]
  await v.getByText('Cliente Liberado E2E').first().waitFor({ timeout: 60000 })
  txt = await v.locator('body').innerText()
  log(!txt.includes('Secreto'), 'acesso vê só o cliente liberado')
  log(!/Prospecção|SDR|Configurações|Relatórios|Extensões/.test(await v.locator('aside').first().innerText().catch(() => '')), 'menus não liberados não aparecem')
  for (const s of ['configuracoes', 'clientes-prospecao', 'sdr', 'contas', 'relatorios']) {
    const r = await v.goto(`${HUB}/a/${vSlug}/${s}`)
    log(r.status() === 404 || (await v.locator('body').innerText()).includes('404'), `/${s} bloqueado pelo endereço`)
  }
  log([404].includes((await v.goto(`${HUB}/a/${WS}/visao-geral`)).status()), 'workspace do ADM não abre')
  const acc = (await get(`workspace_accesses?label=eq.Pessoa%20Ver%20E2E&select=*`))[0]
  made.ws.push(acc.workspace_id)
  made.users.push(acc.user_id)
  const childClient = (await get(`clients?workspace_id=eq.${acc.workspace_id}&select=id`))[0]
  await v.goto(`${HUB}/a/${vSlug}/clientes/${childClient.id}`)
  await v.getByText(/R\$\s700,00/).first().waitFor({ timeout: 60000 })
  log(true, 'números do cliente emprestado vêm da conexão do ADM')
  log((await v.getByRole('button', { name: 'Link do cliente' }).count()) === 0, '"só ver" não cria link de cliente')

  // API direta com a sessão da pessoa (sem passar pela tela)
  let j = asUser((await signIn(vMail, vPass)).access_token)
  log((await (await j(`clients?workspace_id=eq.${WS_ID}`)).json()).length === 0, 'RLS: não lê clientes do ADM')
  log(!(await j('workspace_accesses?select=*')).ok, 'RLS: não lê a tabela de permissões')
  log(!(await j('account_shares?select=*')).ok && !(await j('client_panel_links?select=*')).ok, 'RLS: não lê empréstimos nem links')
  log(!(await j(`workspace_accesses?id=eq.${acc.id}`, { method: 'PATCH', body: '{"can_edit":true}' })).ok, 'RLS: não altera a própria permissão')
  const up = await j(`members?workspace_id=eq.${acc.workspace_id}&user_id=eq.${acc.user_id}`, { method: 'PATCH', body: '{"role":"coordenador"}' })
  log(!up.ok || (await up.json()).length === 0, 'RLS: não vira coordenador sozinho')
  log(!(await j('clients', { method: 'POST', body: JSON.stringify({ workspace_id: acc.workspace_id, name: 'x' }) })).ok, 'RLS: "só ver" não cria cliente')
  const again = await v.goto(HUB + p1)
  log((await v.locator('body').innerText()).includes('Link indisponível') && again.ok(), 'link de convite funciona uma vez só')

  // ---------- Acesso "editar" ----------
  const eMail = `e2e-edit-${Date.now()}@undercut-demo.example`
  const ePass = randomBytes(12).toString('base64url')
  const e = await accept(await create('Pessoa Edita E2E', true, ['Contas de anúncio']), eMail, ePass)
  const eSlug = e.url().match(/\/a\/([^/]+)/)[1]
  const acc2 = (await get(`workspace_accesses?label=eq.Pessoa%20Edita%20E2E&select=*`))[0]
  made.ws.push(acc2.workspace_id)
  made.users.push(acc2.user_id)
  await e.goto(`${HUB}/a/${eSlug}/configuracoes?tab=integracoes`)
  log(await e.getByRole('link', { name: /Conectar com o Facebook/ }).isVisible(), '"editar" pode conectar o próprio Facebook')
  log((await e.getByRole('tab', { name: 'Acessos' }).count()) === 0 && (await e.getByRole('tab', { name: 'Equipe e acessos' }).count()) === 0, '"editar" não vê criação de acessos')
  j = asUser((await signIn(eMail, ePass)).access_token)
  log(!(await j('members', { method: 'POST', body: JSON.stringify({ workspace_id: acc2.workspace_id, user_id: acc.user_id, role: 'editor' }) })).ok, 'RLS: "editar" não adiciona pessoas')
  // Tenta usar a conexão do ADM em uma conta que não foi emprestada.
  const evil = await (await j('ad_accounts', { method: 'POST', body: JSON.stringify({ workspace_id: acc2.workspace_id, platform: 'meta', external_account_id: 'act_77002', name: 'Invasão', is_watched: true }) })).json()
  const cl2 = await (await j('clients', { method: 'POST', body: JSON.stringify({ workspace_id: acc2.workspace_id, name: 'Invasão' }) })).json()
  await j(`ad_accounts?id=eq.${evil[0].id}`, { method: 'PATCH', body: JSON.stringify({ client_id: cl2[0].id }) })
  await e.goto(`${HUB}/a/${eSlug}/clientes/${cl2[0].id}`)
  await e.getByText(/sem conexão ativa/).first().waitFor({ timeout: 60000 })
  log(true, 'conta não emprestada não usa a conexão do ADM')
  const shared = (await get(`account_shares?workspace_id=eq.${acc2.workspace_id}&select=ad_account_id`))[0]
  await j(`ad_accounts?id=eq.${evil[0].id}`, { method: 'DELETE' })
  await j(`ad_accounts?id=eq.${shared.ad_account_id}`, { method: 'PATCH', body: JSON.stringify({ external_account_id: 'act_77002', client_id: cl2[0].id }) })
  await e.reload()
  await e.getByText(/sem conexão ativa/).first().waitFor({ timeout: 60000 })
  log(true, 'trocar o id da conta emprestada também não funciona')
  await j('sdr_settings', { method: 'POST', body: JSON.stringify({ workspace_id: acc2.workspace_id, radar_enabled: true }) })

  // ---------- ADM: bloquear, senha, retirar cliente ----------
  await page.goto(`${HUB}/a/${WS}/configuracoes?tab=acessos`)
  const row = page.locator('li', { hasText: 'Pessoa Ver E2E' })
  log((await row.innerText()).includes(vMail), 'ADM vê o e-mail e o último acesso')
  if (OUT) await page.screenshot({ path: `${OUT}/acessos.png`, fullPage: true })
  await row.getByRole('button', { name: 'Gerar senha nova' }).click()
  await row.getByRole('button', { name: /Confirmar: trocar/ }).click()
  const np = await page.getByRole('textbox', { name: 'Senha nova' }).inputValue({ timeout: 30000 })
  log(Boolean((await signIn(vMail, np)).access_token) && !(await signIn(vMail, vPass)).access_token, 'senha nova entra e a antiga não')
  await page.getByRole('button', { name: 'Fechar' }).last().click()
  await row.getByRole('button', { name: 'Link para trocar senha' }).click()
  const rp = new URL(await page.getByRole('textbox', { name: 'Link de acesso' }).inputValue({ timeout: 30000 })).pathname
  const rs = await (await browser.newContext()).newPage()
  await rs.goto(HUB + rp)
  const p3 = randomBytes(12).toString('base64url')
  await rs.fill('#password', p3)
  await rs.fill('#confirm', p3)
  await rs.keyboard.press('Enter')
  await rs.waitForURL(/visao-geral/, { timeout: 60000 })
  log(Boolean((await signIn(vMail, p3)).access_token), 'link de troca de senha funciona')
  await page.getByRole('button', { name: 'Fechar' }).last().click()
  const before = (await signIn(vMail, p3)).access_token
  await row.getByRole('button', { name: 'Bloquear' }).click()
  await row.getByRole('button', { name: 'Confirmar bloqueio' }).click()
  await page.getByText('Acesso bloqueado.').waitFor()
  log((await (await asUser(before)(`clients?workspace_id=eq.${acc.workspace_id}`)).json()).length === 0, 'bloqueio vale na hora, mesmo com sessão aberta')
  await rs.goto(`${HUB}/onboarding`)
  if (await rs.locator('#name').count()) {
    await rs.fill('#name', 'Fuga E2E')
    await rs.fill('#slug', `fuga-${Date.now()}`)
    await rs.keyboard.press('Enter')
    await rs.getByText('Peça um link de acesso').waitFor({ timeout: 30000 })
  }
  log((await get('workspaces?name=eq.Fuga%20E2E')).length === 0, 'bloqueado não cria workspace por conta própria')
  await row.getByRole('button', { name: 'Desbloquear' }).click()
  await page.getByText('Acesso liberado.').waitFor()
  await page.waitForTimeout(1500)
  await row.getByRole('button', { name: 'Editar visualização' }).click()
  await page.getByLabel('Cliente Liberado E2E').uncheck()
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('Acesso atualizado.').waitFor({ timeout: 30000 })
  log((await get(`clients?workspace_id=eq.${acc.workspace_id}`)).length === 0 && (await get(`ad_accounts?workspace_id=eq.${acc.workspace_id}`)).length === 0, 'retirar o cliente apaga a cópia')
  log((await get(`clients?id=eq.${cA.id}`)).length === 1 && (await get(`ad_accounts?client_id=eq.${cA.id}`)).length === 1, 'o cliente do ADM continua intacto')
  log(errors.length === 0, `sem erros de JavaScript ${errors.slice(0, 2).join(' | ')}`)
} catch (err) {
  log(false, `interrompido: ${String(err?.message ?? err).slice(0, 400)}`)
  if (OUT) await page.screenshot({ path: `${OUT}/erro.png`, fullPage: true }).catch(() => {})
} finally {
  for (const w of made.ws) await rest(`workspaces?id=eq.${w}`, { method: 'DELETE' })
  await rest(`ad_accounts?workspace_id=eq.${WS_ID}&external_account_id=in.(act_77001,act_77002)`, { method: 'DELETE' })
  for (const c of made.clients) await rest(`clients?id=eq.${c}`, { method: 'DELETE' })
  if (conn) await rest(`meta_connections?id=eq.${conn.id}`, { method: 'DELETE' })
  for (const u of made.users.filter(Boolean)) await fetch(`${SB}/auth/v1/admin/users/${u}`, { method: 'DELETE', headers: H })
  await browser.close()
  mock.close()
  console.log(`\n${pass} passou · ${fail} falhou`)
  process.exit(fail ? 1 : 0)
}
