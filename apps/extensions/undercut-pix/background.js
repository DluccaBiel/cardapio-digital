// Abastecimento PIX — coleta 100% automática (v0.19.0: sempre um Pix novo, UMA conta por vez): sem botão na página. Guarda a chave fora da página.
const HUB = 'https://undercuthub.vercel.app'
// Leitura-e-escrita de screenJobs/pending em fila: várias telas rodam ao mesmo tempo e não podem apagar a anotação da outra.
let chain = Promise.resolve()
const locked = (fn) => (chain = chain.then(fn, fn))
// Link de Pix pendente (EBANX/dLocal) cujo código JÁ foi usado num abastecimento anterior: a Meta continua mostrando
// esse Pix como pendente enquanto o cliente não paga. Não serve para um pedido novo (16/12/2026, Ilhas Caipiras).
// pay.dlocal.com: o caminho já identifica o Pix (N-…). Nas outras telas (facebook.dlocal.com/fb-payments, EBANX) o Pix
// está nos parâmetros, então o endereço inteiro é a chave.
const payKey = (u) => { try { const x = new URL(u); return x.hostname === 'pay.dlocal.com' ? x.hostname + x.pathname : x.hostname + x.pathname + x.search } catch { return String(u || '') } }
const USED_TTL = 7 * 24 * 60 * 60_000
const edit = (name, fn) => locked(async () => { const o = (await chrome.storage.local.get(name))[name] || {}; const r = await fn(o); await chrome.storage.local.set({ [name]: o }); return r })

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  // "Gerar agora" do ícone da extensão.
  if (msg.type === 'runNow') { chrome.storage.local.set({ retryAt: {}, autoLock: 0 }).then(() => self.ucAutoTick()).then((r) => reply(r)); return true }
  if (msg.type === 'queue') {
    ;(async () => {
      const { key } = await chrome.storage.local.get('key')
      if (!key) return { ok: false, message: 'Entre na extensão (ícone na barra do Chrome) para ver a fila.' }
      try {
        const r = await fetch(`${HUB}/api/v1/pix/queue`, { headers: { 'X-API-Key': key } })
        const j = await r.json().catch(() => null)
        return r.ok ? { ok: true, items: j.data } : { ok: false, message: j?.error?.message || `Erro ${r.status}` }
      } catch { return { ok: false, message: 'Sem conexão com o Undercut.' } }
    })().then(reply)
    return true
  }
  // A Meta mandou para a tela da EBANX: abre e lembra QUAL conta e valor aquela aba representa.
  if (msg.type === 'openPix') {
    ;(async () => {
      let u
      try { u = new URL(msg.url) } catch { return { ok: false, message: 'Endereço inválido.' } }
      if (u.protocol !== 'https:' || !/(^|\.)ebanx\.com$/.test(u.hostname)) return { ok: false, message: 'A Meta mandou para um site que não é a EBANX. Não abri.' }
      const tab = await chrome.tabs.create({ url: u.href, active: false })
      await edit('pending', (p) => { p[tab.id] = { id: msg.id, account_id: msg.account_id, amount: msg.amount, client_name: msg.client_name, at: Date.now(), close: true } })
      return { ok: true }
    })().then(reply)
    return true
  }
  if (msg.type === 'pendingForMe') {
    ;(async () => {
      const { pending = {} } = await chrome.storage.local.get('pending')
      const p = sender.tab && pending[sender.tab.id]
      return p && Date.now() - p.at < 15 * 60_000 ? p : null
    })().then(reply)
    return true
  }
  if (msg.type === 'pendingDone') {
    ;(async () => {
      const mine = await edit('pending', (p) => { const m = sender.tab && p[sender.tab.id]; if (sender.tab) delete p[sender.tab.id]; return m })
      if (mine?.close) setTimeout(() => (mine.win ? chrome.windows.remove(mine.win) : chrome.tabs.remove(sender.tab.id)).catch(() => undefined), msg.keep || 4000) // aba aberta pela coleta automática
      if (mine && msg.line) await chrome.storage.local.set({ screenLast: { at: Date.now(), line: `${mine.client_name}: ${msg.line}` } })
      if (mine?.id && msg.failed) {
        const { key, retryAt = {}, usedPay = {}, reported = {}, soon = {} } = await chrome.storage.local.get(['key', 'retryAt', 'usedPay', 'reported', 'soon'])
        let line = String(msg.line)
        if ((msg.used || mine.reuse) && mine.url) {
          // Pix pendente antigo, já enviado antes: nunca mais usa esse link. Tenta de novo em 30 s: lê outro pendente
          // do mesmo valor ou, se não houver, gera um Pix novo.
          usedPay[mine.url] = Date.now()
          for (const k of Object.keys(usedPay)) if (Date.now() - usedPay[k] > USED_TTL) delete usedPay[k]
          retryAt[mine.id] = soon[mine.id] = Date.now() + 30_000
          const v = mine.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
          line = msg.used
            ? `o Pix pendente de ${v} desta conta é um código JÁ enviado em outro abastecimento (o cliente ainda não pagou aquele). Não reenvio: procuro outro pendente ou gero um Pix novo em 30 s.`
            : `o Pix pendente antigo de ${v} desta conta não serviu (${String(msg.line).slice(0, 120)}). Não uso mais ele: procuro outro pendente ou gero um Pix novo em 30 s.`
        } else {
          // v0.18.0: não lê pendentes antigos: em 3 min gera um Pix NOVO.
          retryAt[mine.id] = soon[mine.id] = Date.now() + 3 * 60_000
        }
        reported[mine.id] = Date.now() // a rodada que abriu esta tela não pode apagar este aviso com "lendo o código dele"
        await chrome.storage.local.set({ retryAt, usedPay, reported, soon })
        if (key) await fetch(`${HUB}/api/v1/pix/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify({ items: [{ id: mine.id, message: line.slice(0, 300) }] }) }).catch(() => undefined)
      }
      return true
    })().then(reply)
    return true
  }
  // Aba de geração PELA TELA: qual pedido ela representa.
  if (msg.type === 'screenJobForMe') {
    ;(async () => {
      const { screenJobs = {}, usedPay = {} } = await chrome.storage.local.get(['screenJobs', 'usedPay'])
      const j = sender.tab && screenJobs[sender.tab.id]
      return j && Date.now() - j.at < 11 * 60_000 ? { ...j, used: Object.keys(usedPay).filter((k) => Date.now() - usedPay[k] < USED_TTL) } : null
    })().then(reply)
    return true
  }
  // A Meta abriu uma aba/janela nova (segunda tela do Pix) a partir da tela desta conta?
  if (msg.type === 'myChild') {
    chrome.storage.local.get('screenJobs').then(({ screenJobs = {} }) => reply({ child: Boolean(sender.tab && screenJobs[sender.tab.id]?.child) }))
    return true
  }
  if (msg.type === 'screenStep') {
    edit('screenJobs', (j) => { if (sender.tab && j[sender.tab.id]) j[sender.tab.id].advanced = Date.now(); return true }).then(reply)
    return true
  }
  if (msg.type === 'screenDone') {
    edit('screenJobs', (j) => { if (sender.tab && j[sender.tab.id]) j[sender.tab.id].result = msg.line; return true }).then(reply)
    return true
  }
  // "Abrir PIX": a Meta manda para a página dela de pagamento de terceiros; só abre esse endereço exato.
  if (msg.type === 'openThird') {
    ;(async () => {
      const { screenJobs = {} } = await chrome.storage.local.get('screenJobs')
      const j = sender.tab && screenJobs[sender.tab.id]
      if (!j || String(j.account_id) !== String(msg.account_id) || Math.abs(j.amount - msg.amount) > 0.004) return { ok: false, message: 'A aba não bate com o pedido. Não abri.' }
      let u
      try { u = new URL(msg.url) } catch { return { ok: false, message: 'Endereço inválido.' } }
      const third = u.hostname === 'www.facebook.com' && u.pathname.startsWith('/billing_interfaces/third_party_initialization/')
      const pay = /(^|\.)ebanx\.com$/.test(u.hostname) || /(^|\.)dlocal\.com$/.test(u.hostname)
      if (u.protocol !== 'https:' || !(third || pay)) return { ok: false, message: 'A Meta mandou para um endereço inesperado. Não abri.' }
      const win = await chrome.windows.create(j.visible === 'calm' ? { url: u.href, focused: false, type: 'normal', width: 1100, height: 800 } : j.visible ? { url: u.href, focused: true, type: 'normal', width: 1280, height: 900 } : { url: u.href, focused: false, state: 'minimized' })
      const tab = win.tabs[0]
      await edit('pending', (p) => { p[tab.id] = { id: j.id, account_id: j.account_id, amount: j.amount, client_name: j.client_name, at: Date.now(), close: true, win: win.id, url: payKey(u.href), reuse: Boolean(msg.reuse) } })
      return { ok: true }
    })().then(reply)
    return true
  }
  if (msg.type === 'capture') {
    ;(async () => {
      const { key } = await chrome.storage.local.get('key')
      if (!key) return { ok: false, message: 'Entre na extensão para guardar o Pix.' }
      try {
        const r = await fetch(`${HUB}/api/v1/pix/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify(msg.body) })
        const j = await r.json().catch(() => null)
        return r.ok ? { ok: true, message: `Guardado para ${j.data.client_name}. Confira e dê o OK no Undercut.` } : { ok: false, message: j?.error?.message || `Erro ${r.status}` }
      } catch { return { ok: false, message: 'Sem conexão com o Undercut.' } }
    })().then(reply)
    return true
  }
})

// A Meta pode abrir a segunda tela do Pix numa ABA/JANELA nova (sem passar pelo hook): a aba nova nasce com o
// "openerTabId" da tela da conta. Passa a representar o mesmo pedido e o ebanx.js lê o código quando ela chegar na EBANX/dLocal.
chrome.tabs.onCreated.addListener((tab) => {
  if (!tab.openerTabId) return
  locked(async () => {
    const { screenJobs = {}, pending = {} } = await chrome.storage.local.get(['screenJobs', 'pending'])
    const j = screenJobs[tab.openerTabId]
    if (!j || !j.advanced) return
    j.child = tab.id
    pending[tab.id] = { id: j.id, account_id: j.account_id, amount: j.amount, client_name: j.client_name, at: Date.now(), close: true }
    await chrome.storage.local.set({ screenJobs, pending })
    // Janela escondida também precisa da página "acordada" para a EBANX/dLocal desenhar o código.
    await awake(true)
  })
})

// ---------- coleta automática ----------
// A cada 30 s: se há pedido esperando o Pix, gera sozinho. Contas que já se sabe que usam a TELA vão direto para ela
// (várias ao mesmo tempo, cada uma na própria janela minimizada); as outras usam o pedido direto da Meta numa aba
// do Gerenciador. Repetição do mesmo pedido: 15 min se algo pode ter sido gerado; 3 min se nada foi gerado.
const AUTO = 'uc-pix-auto'
const ADS = 'https://adsmanager.facebook.com/adsmanager/billing_hub/accounts'
// 30/12/2026: uma conta por vez. Três janelas da Meta juntas pesavam o PC e a Meta deixava de mostrar o Pix.
const SCREEN_PARALLEL = 1
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
const ensureAlarm = () => chrome.alarms.create(AUTO, { periodInMinutes: 0.5 })
chrome.runtime.onInstalled.addListener(ensureAlarm)
// v0.17.0: a v0.15/0.16 marcava "pode ter gerado" quando um Pix pendente ANTIGO não abria (nada novo tinha sido criado),
// e o pedido ficava 3 h só procurando. Essas marcas têm o mesmo horário do aviso (reported): limpa só elas.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'update') return
  // v0.18.0: não existe mais "só procurar o pendente": libera todos os pedidos para gerar um Pix novo já.
  await chrome.storage.local.set({ maybe: {}, retryAt: {}, soon: {} })
})
chrome.runtime.onStartup.addListener(ensureAlarm)
chrome.alarms.onAlarm.addListener((a) => { if (a.name === AUTO) self.ucAutoTick() })
// Garante o relógio sempre que o service worker sobe (recarga, atualização, Chrome reaberto): sem ele a coleta para em silêncio.
chrome.alarms.get(AUTO).then((a) => { if (!a || a.periodInMinutes !== 0.5) ensureAlarm() })
// A tela "Abastecimento PIX" do Undercut avisa quando há pedido esperando: começa na hora.
// Se já estiver rodando, roda de novo assim que terminar.
let again = false
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg.type !== 'kick') return
  if (!sender.tab || !sender.tab.url || !sender.tab.url.startsWith(HUB + '/')) return
  chrome.storage.local.get('autoLock').then(({ autoLock = 0 }) => {
    if (Date.now() - autoLock < 4 * 60_000) again = true
    else self.ucAutoTick()
  })
})

async function badge(n, color = '#d7141f') {
  await chrome.action.setBadgeBackgroundColor({ color })
  await chrome.action.setBadgeText({ text: n ? String(Math.min(n, 99)) : '' })
}
async function tabReady(id, ms = 40_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { const t = await chrome.tabs.get(id).catch(() => null); if (!t) return false; if (t.status === 'complete') return true; await wait(400) }
  return false
}
/** Próxima tentativa do pedido conforme o que aconteceu. */
// v0.18.0: qualquer falha = gera um Pix NOVO em 3 min (o que está lendo a 2ª tela fica de fora enquanto ela estiver aberta).
const nextTry = (line, now) => now + (line && /guardado ✓/.test(line) ? 60 * 60_000 : 3 * 60_000)
/** Conta que usa a tela: lembrada por 1 dia (depois tenta o pedido direto de novo). */
const ROUTE_TTL = 24 * 60 * 60_000
const viaScreen = (routes, id) => typeof routes[String(id)] === 'number' && Date.now() - routes[String(id)] < ROUTE_TTL

self.ucAutoTick = async function () {
  const { key, auto = true, autoLock = 0, retryAt = {}, routes = {} } = await chrome.storage.local.get(['key', 'auto', 'autoLock', 'retryAt', 'routes'])
  if (!key) return 'sem login'
  await stalePending(key)
  if (Date.now() - autoLock < 4 * 60_000) return 'já rodando'
  const { pending = {} } = await chrome.storage.local.get('pending')
  if (!Object.values(pending).some((p) => Date.now() - p.at < 5 * 60_000)) await awake(false)
  let items
  try {
    const r = await fetch(`${HUB}/api/v1/pix/queue`, { headers: { 'X-API-Key': key } })
    if (!r.ok) return `fila ${r.status}`
    items = (await r.json()).data || []
  } catch { return 'sem conexão' }
  await badge(items.length)
  if (!auto) return 'desligado'
  const now = Date.now()
  for (const id of Object.keys(retryAt)) if (now > retryAt[id] + 60 * 60_000) delete retryAt[id]
  // retryAt[id] = a partir de quando o pedido pode ser tentado de novo.
  // Pedido cuja 2ª tela do Pix ainda está aberta lendo o código: espera ela terminar (até 4 min).
  const reading = new Set(Object.values(pending).filter((p) => now - p.at < 4 * 60_000).map((p) => p.id))
  const todo = items.filter((i) => !(retryAt[i.id] && now < retryAt[i.id]) && !reading.has(i.id))
  if (!todo.length) return 'nada novo'
  await chrome.storage.local.set({ autoLock: now, retryAt: { ...retryAt, ...Object.fromEntries(todo.map((i) => [i.id, now + 15 * 60_000])) } })
  // Pedido que pode já ter criado um Pix vai pela tela, só para procurar o pendente (nunca pelo pedido direto, que criaria outro).
  const looking = () => false // v0.18.0: nunca só procura pendente antigo
  const direct = todo.filter((i) => !viaScreen(routes, i.account_id) && !looking(i))
  const screen = todo.filter((i) => viaScreen(routes, i.account_id) || looking(i))
  const lines = []
  const result = {} // id → linha
  let opened = null
  try {
    if (direct.length) {
      let [tab] = await chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' })
      if (!tab) { tab = opened = await chrome.tabs.create({ url: ADS, active: false }); await tabReady(tab.id) }
      let res = null
      for (let i = 0; i < 16 && !res; i++) { // espera a página carregar a sessão
        res = await chrome.tabs.sendMessage(tab.id, { type: 'autoGenerate', items: direct }).catch(() => null)
        if (res?.retry) res = null
        if (!res && i === 6) { await chrome.tabs.reload(tab.id).catch(() => undefined); await tabReady(tab.id) } // página travada: recarrega uma vez
        if (!res) await wait(1500)
      }
      if (!res) for (const i of direct) result[i.id] = `${i.client_name}: a aba do Gerenciador não respondeu. Faça login no Facebook neste Chrome.`
      for (const l of res?.lines || []) { const it = direct.find((i) => l.startsWith(`${i.client_name}:`)); if (it) result[it.id] = l; else lines.push(l) }
      // Conta que recusou o pedido direto (ou não devolveu código): da próxima vez já vai direto para a tela.
      for (const it of res?.screen || []) { routes[String(it.account_id)] = Date.now(); screen.push(it) }
      if (res?.screen?.length) await chrome.storage.local.set({ routes })
    }
    // Tela: várias ao mesmo tempo (cada uma na própria janela minimizada).
    const queueS = [...screen]
    await Promise.all(Array.from({ length: Math.min(SCREEN_PARALLEL, queueS.length) }, async () => {
      for (let it = queueS.shift(); it; it = queueS.shift()) result[it.id] = await screenJob(it)
    }))
    for (const it of todo) if (result[it.id]) lines.push(result[it.id])
    const { retryAt: t = {} } = await chrome.storage.local.get('retryAt')
    const { soon = {} } = await chrome.storage.local.get('soon')
    for (const it of todo) t[it.id] = soon[it.id] && Date.now() - soon[it.id] < 5 * 60_000 ? soon[it.id] : nextTry(result[it.id], Date.now())
    for (const it of todo) delete soon[it.id]
    await chrome.storage.local.set({ retryAt: t, maybe: {}, soon, autoLast: { at: Date.now(), lines } })
    await reportLines(key, todo, lines)
    return lines.join('\n')
  } finally {
    if (opened) await wait(2000).then(() => chrome.tabs.remove(opened.id).catch(() => undefined))
    await chrome.storage.local.set({ autoLock: 0 })
    if (again) { again = false; setTimeout(() => self.ucAutoTick(), 2000) }
  }
}

/**
 * Tela do Pix (EBANX/dLocal) aberta pela extensão que não respondeu em 4 min (ex.: endereço novo da dLocal em que a
 * extensão não rodava, 16/12/2026): fecha a janela e avisa o Undercut, em vez de ficar parada sem aviso.
 * O pedido fica marcado como "pode ter gerado": as próximas tentativas só procuram o Pix pendente, nunca criam outro.
 */
async function stalePending(key) {
  const old = await edit('pending', (p) => {
    const out = []
    for (const [tab, x] of Object.entries(p)) if (Date.now() - x.at > 4 * 60_000) { out.push({ ...x, tab: Number(tab) }); delete p[tab] }
    return out
  })
  if (!old.length) return
  const { retryAt = {}, usedPay = {}, soon = {} } = await chrome.storage.local.get(['retryAt', 'usedPay', 'soon'])
  for (const x of old) {
    if (x.win) await chrome.windows.remove(x.win).catch(() => undefined)
    else if (x.close && x.tab) await chrome.tabs.remove(x.tab).catch(() => undefined)
    if (!x.id) continue
    // Pix pendente ANTIGO que não abriu o código (ex.: "Data de vencimento indisponível"): nada novo foi criado agora.
    // Descarta esse link e tenta de novo em 30 s (outro pendente ou um Pix novo).
    if (x.reuse && x.url) { usedPay[x.url] = Date.now(); retryAt[x.id] = soon[x.id] = Date.now() + 30_000; continue }
    retryAt[x.id] = soon[x.id] = Date.now() + 60_000 // v0.18.0: gera um Pix novo em 1 min
  }
  await chrome.storage.local.set({ usedPay, soon })
  const { reported = {} } = await chrome.storage.local.get('reported')
  for (const x of old) if (x.id) reported[x.id] = Date.now()
  await chrome.storage.local.set({ retryAt, reported })
  const items = old.filter((x) => x.id).map((x) => ({ id: x.id, message: x.reuse
    ? 'o Pix pendente antigo desta conta não mostrou o código em 4 min (deve estar vencido). Não uso mais ele: procuro outro pendente ou gero um Pix novo em 30 s.'
    : 'a segunda tela do Pix (EBANX/dLocal) não mostrou o código em 4 min. Gero um Pix novo em 1 min.' }))
  if (key && items.length) await fetch(`${HUB}/api/v1/pix/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify({ items }) }).catch(() => undefined)
}

/** Conta ao Undercut o que aconteceu com cada pedido (aparece na tela, inclusive no celular). Nunca manda código Pix. */
async function reportLines(key, todo, lines) {
  const { reported = {} } = await chrome.storage.local.get('reported')
  for (const id of Object.keys(reported)) if (Date.now() - reported[id] > 10 * 60_000) delete reported[id]
  await chrome.storage.local.set({ reported })
  const items = todo
    .filter((i) => !(reported[i.id] && Date.now() - reported[i.id] < 3 * 60_000)) // a tela do Pix já contou algo mais novo
    .map((i) => {
      const mine = lines.filter((l) => l.startsWith(`${i.client_name}:`))
      const line = mine.length ? mine[mine.length - 1].slice(i.client_name.length + 1).trim() : lines.length === 1 ? lines[0] : ''
      return { id: i.id, message: line.slice(0, 300) }
    })
    .filter((x) => x.message && !/guardado ✓/.test(x.message))
  if (!items.length) return
  await fetch(`${HUB}/api/v1/pix/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify({ items }) }).catch(() => undefined)
}

const DETAILS = (id) => `https://adsmanager.facebook.com/adsmanager/billing_hub/accounts/details?asset_id=${id}&act=${id}&payment_account_id=${id}`
// Sem nada na frente: a conta abre numa janela MINIMIZADA da extensão, com o awake.js fazendo a página se ver visível.
// Só se a tela escondida falhar antes de gerar qualquer coisa, tenta de novo numa janela à frente (fecha sozinha).
const AWAKE = 'uc-awake'
const HIDDEN_FAIL = /não consegui ler o valor total|"Adicionar fundos" não abriu|não achei o campo do valor|não achei a opção PIX|não consegui deixar SÓ o PIX|não respondeu em|não achei "Adicionar saldo"/
async function awake(on) {
  const has = (await chrome.scripting.getRegisteredContentScripts({ ids: [AWAKE] }).catch(() => [])).length > 0
  if (on && !has) {
    await chrome.scripting
      .registerContentScripts([{ id: AWAKE, js: ['awake.js'], matches: ['https://adsmanager.facebook.com/*', 'https://business.facebook.com/*', 'https://www.facebook.com/*', 'https://*.ebanx.com/*', 'https://*.dlocal.com/*'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }])
      .catch(() => undefined)
  }
  if (!on && has) await chrome.scripting.unregisterContentScripts({ ids: [AWAKE] }).catch(() => undefined)
}
async function screenJob(item) {
  if (!/^\d{5,25}$/.test(String(item.account_id))) return `${item.client_name}: conta inválida.`
  await awake(true) // desligado na próxima volta do relógio sem tela pendente (a 2ª tela do Pix ainda pode estar abrindo)
  // Conta em que a janela escondida chegou ao "Avançar" e a Meta não mostrou o Pix: na próxima vez abre numa janela
  // normal (sem roubar o foco), onde o Chrome não desacelera a página. Lembrado por 1 dia.
  const { showAcct = {} } = await chrome.storage.local.get('showAcct')
  const key = String(item.account_id)
  if (showAcct[key] && Date.now() - showAcct[key] < 24 * 60 * 60_000) return screenTry(item, 'calm')
  const first = await screenTry(item, false)
  if (/não mostrou o Pix em 2 min/.test(first)) { showAcct[key] = Date.now(); await chrome.storage.local.set({ showAcct }) }
  if (!HIDDEN_FAIL.test(first)) return first
  const second = await screenTry(item, true)
  return `${second} (escondido não deu: ${first.slice(item.client_name.length + 2, item.client_name.length + 80)})`
}
/** Uma tentativa: abre a conta (janela minimizada ou à frente) e espera o screen.js dizer o que houve. Até 2 min (o normal é ~20 s). */
async function screenTry(item, visible) {
  const win = await chrome.windows.create(
    visible === 'calm' ? { url: DETAILS(item.account_id), focused: false, type: 'normal', width: 1100, height: 800 }
      : visible ? { url: DETAILS(item.account_id), focused: true, type: 'normal', width: 1280, height: 900 } : { url: DETAILS(item.account_id), focused: false, state: 'minimized' },
  )
  const tab = win.tabs[0]
  const lookOnly = false
  await edit('screenJobs', (jobs) => {
    for (const [id, j] of Object.entries(jobs)) if (Date.now() - j.at > 10 * 60_000) delete jobs[id]
    jobs[tab.id] = { id: item.id, account_id: String(item.account_id), amount: item.amount, client_name: item.client_name, at: Date.now(), visible, lookOnly }
  })
  let line = null, advanced = 0
  const t0 = Date.now()
  // Até 2 min para chegar ao "Avançar"; depois dele, mais 3 min para a Meta mostrar o Pix ou, sem resposta, recarregar a
  // página e ler o Pix em "Fundos pré-pagos pendentes" (nunca fecha a janela no meio).
  // "advanced" é renovado a cada nova procura depois do "Avançar" (o screen.js recarrega e procura até 4 vezes).
  while (!line && Date.now() - (advanced || t0) < (advanced ? 240_000 : 120_000) && Date.now() - t0 < 600_000) {
    await wait(1500)
    await chrome.storage.local.set({ autoLock: Date.now() }) // ainda rodando: não deixa outra rodada começar junto
    const { screenJobs: s = {} } = await chrome.storage.local.get('screenJobs')
    line = s[tab.id]?.result || null
    advanced = s[tab.id]?.advanced || 0
  }
  const child = await edit('screenJobs', (jobs) => { const c = jobs[tab.id]?.child; delete jobs[tab.id]; return c })
  await wait(4000) // deixa a Meta terminar de gravar antes de fechar
  // A segunda tela do Pix abriu como aba NESTA janela: fecha só a aba da conta (a outra ainda está lendo o código e fecha sozinha).
  const childTab = child ? await chrome.tabs.get(child).catch(() => null) : null
  if (childTab && childTab.windowId === win.id) await chrome.tabs.remove(tab.id).catch(() => undefined)
  else await chrome.windows.remove(win.id).catch(() => undefined)
  return line || (advanced ? `${item.client_name}: a Meta não terminou depois do "Avançar". Gero um Pix novo na próxima rodada (3 min).` : `${item.client_name}: a tela da Meta não respondeu em 2 min. Nada foi gerado.`)
}
