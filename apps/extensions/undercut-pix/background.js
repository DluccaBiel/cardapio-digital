// Reinjeta o leitor quando a página da Meta troca durante Ensinar/Gerar, só na aba escolhida. Guarda a chave fora da página.
const HUB = 'https://undercuthub.vercel.app'
const META = /^https:\/\/([a-z-]+\.)*facebook\.com\//
const inject = (tabId) => chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js', 'report.js', 'engine.js'] }).catch(() => undefined)

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !META.test(tab.url || '')) return
  const { learn, run } = await chrome.storage.local.get(['learn', 'run'])
  if ((learn && learn.tabId === tabId) || (run && run.tabId === tabId)) inject(tabId)
})

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  if (msg.type === 'inject') { inject(msg.tabId).then(() => reply({ ok: true })); return true }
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
      const { pending = {} } = await chrome.storage.local.get('pending')
      pending[tab.id] = { account_id: msg.account_id, amount: msg.amount, client_name: msg.client_name, at: Date.now() }
      await chrome.storage.local.set({ pending })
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
      const { pending = {} } = await chrome.storage.local.get('pending')
      const mine = sender.tab && pending[sender.tab.id]
      if (sender.tab) delete pending[sender.tab.id]
      await chrome.storage.local.set({ pending })
      if (mine?.close) setTimeout(() => chrome.tabs.remove(sender.tab.id).catch(() => undefined), 4000) // aba aberta pela coleta automática
      if (mine && msg.line) await chrome.storage.local.set({ screenLast: { at: Date.now(), line: `${mine.client_name}: ${msg.line}` } })
      return true
    })().then(reply)
    return true
  }
  // Aba de geração PELA TELA: qual pedido ela representa.
  if (msg.type === 'screenJobForMe') {
    ;(async () => { const { screenJobs = {} } = await chrome.storage.local.get('screenJobs'); const j = sender.tab && screenJobs[sender.tab.id]; return j && Date.now() - j.at < 5 * 60_000 ? j : null })().then(reply)
    return true
  }
  if (msg.type === 'screenDone') {
    ;(async () => { const { screenJobs = {} } = await chrome.storage.local.get('screenJobs'); if (sender.tab && screenJobs[sender.tab.id]) { screenJobs[sender.tab.id].result = msg.line; await chrome.storage.local.set({ screenJobs }) } return true })().then(reply)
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
      if (u.protocol !== 'https:' || u.hostname !== 'www.facebook.com' || !u.pathname.startsWith('/billing_interfaces/third_party_initialization/')) return { ok: false, message: 'A Meta mandou para um endereço inesperado. Não abri.' }
      const tab = (await chrome.windows.create(j.visible ? { url: u.href, focused: true, type: 'normal', width: 1280, height: 900 } : { url: u.href, focused: false, state: 'minimized' })).tabs[0]
      const { pending = {} } = await chrome.storage.local.get('pending')
      pending[tab.id] = { account_id: j.account_id, amount: j.amount, client_name: j.client_name, at: Date.now(), close: true }
      await chrome.storage.local.set({ pending })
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

// ---------- coleta automática ----------
// A cada minuto: se há pedido esperando o Pix, usa uma aba do Gerenciador (abre uma, se não houver) e gera sozinho.
// Cada pedido é tentado no máximo 1 vez a cada 15 min (nunca gera dois Pix seguidos para o mesmo pedido).
const AUTO = 'uc-pix-auto'
const ADS = 'https://adsmanager.facebook.com/adsmanager/billing_hub/accounts'
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create(AUTO, { periodInMinutes: 1 }))
chrome.runtime.onStartup.addListener(() => chrome.alarms.create(AUTO, { periodInMinutes: 1 }))
chrome.alarms.onAlarm.addListener((a) => { if (a.name === AUTO) self.ucAutoTick() })
// Garante o relógio sempre que o service worker sobe (recarga, atualização, Chrome reaberto): sem ele a coleta para em silêncio.
chrome.alarms.get(AUTO).then((a) => { if (!a) chrome.alarms.create(AUTO, { periodInMinutes: 1 }) })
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
  while (Date.now() - t0 < ms) { const t = await chrome.tabs.get(id).catch(() => null); if (!t) return false; if (t.status === 'complete') return true; await wait(500) }
  return false
}
self.ucAutoTick = async function () {
  const { key, auto = true, autoLock = 0, tried = {} } = await chrome.storage.local.get(['key', 'auto', 'autoLock', 'tried'])
  if (!key) return 'sem login'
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
  for (const id of Object.keys(tried)) if (now - tried[id] > 60 * 60_000) delete tried[id]
  const todo = items.filter((i) => !(tried[i.id] && now - tried[i.id] < 15 * 60_000))
  if (!todo.length) return 'nada novo'
  await chrome.storage.local.set({ autoLock: now, tried: { ...tried, ...Object.fromEntries(todo.map((i) => [i.id, now])) } })
  let opened = null
  try {
    let [tab] = await chrome.tabs.query({ url: 'https://adsmanager.facebook.com/*' })
    if (!tab) { tab = opened = await chrome.tabs.create({ url: ADS, active: false }); await tabReady(tab.id) }
    let res = null
    for (let i = 0; i < 12 && !res; i++) { // espera a página carregar a sessão
      res = await chrome.tabs.sendMessage(tab.id, { type: 'autoGenerate', items: todo }).catch(() => null)
      if (res?.retry) res = null
      if (!res && i === 4) { await chrome.tabs.reload(tab.id).catch(() => undefined); await tabReady(tab.id) } // página travada: recarrega uma vez
      if (!res) await wait(2500)
    }
    if (!res) { // nada foi pedido à Meta: libera os pedidos para a próxima volta
      const { tried: t = {} } = await chrome.storage.local.get('tried')
      for (const i of todo) delete t[i.id]
      await chrome.storage.local.set({ tried: t })
    }
    const lines = res?.lines || ['A aba do Gerenciador não respondeu. Faça login no Facebook.']
    // Contas que recusaram o pedido direto: segue a tela, uma por vez, cada uma na própria aba.
    for (const it of (res?.screen || []).slice(0, 15)) lines.push(await screenJob(it))
    await chrome.storage.local.set({ autoLast: { at: Date.now(), lines } })
    await reportLines(key, todo, lines)
    return lines.join('\n')
  } finally {
    if (opened) await wait(3000).then(() => chrome.tabs.remove(opened.id).catch(() => undefined))
    await chrome.storage.local.set({ autoLock: 0 })
    if (again) { again = false; setTimeout(() => self.ucAutoTick(), 3000) }
  }
}

/** Conta ao Undercut o que aconteceu com cada pedido (aparece na tela, inclusive no celular). Nunca manda código Pix. */
async function reportLines(key, todo, lines) {
  const items = todo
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
      .registerContentScripts([{ id: AWAKE, js: ['awake.js'], matches: ['https://adsmanager.facebook.com/*', 'https://business.facebook.com/*', 'https://www.facebook.com/*', 'https://*.ebanx.com/*', 'https://facebook.dlocal.com/*'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }])
      .catch(() => undefined)
  }
  if (!on && has) await chrome.scripting.unregisterContentScripts({ ids: [AWAKE] }).catch(() => undefined)
}
async function screenJob(item) {
  if (!/^\d{5,25}$/.test(String(item.account_id))) return `${item.client_name}: conta inválida.`
  await awake(true) // desligado na próxima volta do relógio sem tela pendente (a 2ª tela do Pix ainda pode estar abrindo)
  const first = await screenTry(item, false)
  if (!HIDDEN_FAIL.test(first)) return first
  const second = await screenTry(item, true)
  return `${second} (escondido não deu: ${first.slice(item.client_name.length + 2, item.client_name.length + 80)})`
}
/** Uma tentativa: abre a conta (janela minimizada ou à frente) e espera o screen.js dizer o que houve. Até 2 min (o normal é ~20 s). */
async function screenTry(item, visible) {
  const win = await chrome.windows.create(
    visible ? { url: DETAILS(item.account_id), focused: true, type: 'normal', width: 1280, height: 900 } : { url: DETAILS(item.account_id), focused: false, state: 'minimized' },
  )
  const tab = win.tabs[0]
  const { screenJobs = {} } = await chrome.storage.local.get('screenJobs')
  for (const [id, j] of Object.entries(screenJobs)) if (Date.now() - j.at > 10 * 60_000) delete screenJobs[id]
  screenJobs[tab.id] = { account_id: String(item.account_id), amount: item.amount, client_name: item.client_name, at: Date.now(), visible }
  await chrome.storage.local.set({ screenJobs })
  let line = null
  const t0 = Date.now()
  while (!line && Date.now() - t0 < 120_000) {
    await wait(1500)
    await chrome.storage.local.set({ autoLock: Date.now() }) // ainda rodando: não deixa outra rodada começar junto
    const { screenJobs: s = {} } = await chrome.storage.local.get('screenJobs')
    line = s[tab.id]?.result || null
  }
  const { screenJobs: s = {} } = await chrome.storage.local.get('screenJobs')
  delete s[tab.id]
  await chrome.storage.local.set({ screenJobs: s })
  await wait(4000) // deixa a Meta terminar de gravar antes de fechar
  await chrome.windows.remove(win.id).catch(() => undefined)
  return line || `${item.client_name}: a tela da Meta não respondeu em 2 min. Nada foi guardado.`
}
