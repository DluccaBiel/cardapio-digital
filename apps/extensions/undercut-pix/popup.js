const HUB = 'https://undercuthub.vercel.app'
const $ = (id) => document.getElementById(id)
const say = (t) => { $('msg').textContent = t }
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
async function api(path, opts = {}) {
  const { key } = await chrome.storage.local.get('key')
  const r = await fetch(`${HUB}/api/v1${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) } })
  const j = await r.json().catch(() => null)
  if (r.status === 401 && key) { await chrome.storage.local.remove('key'); show() }
  if (!r.ok) throw new Error(j?.error?.message || `Erro ${r.status}`)
  return j.data
}
async function show() {
  const { key } = await chrome.storage.local.get('key')
  $('login').hidden = Boolean(key); $('app').hidden = !key
  if (key) list()
}
async function list() {
  try {
    const q = await api('/pix/queue')
    $('list').replaceChildren(...q.map((t) => {
      const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('small'), a = document.createElement('a')
      b.textContent = `${t.client_name} · ${brl(t.amount)}`; s.textContent = `${t.account_name} · ${t.account_id}`
      const g = document.createElement('button'); g.textContent = 'Gerar (repetir passos)'; g.style.marginTop = '6px'; g.addEventListener('click', () => start(t))
      a.textContent = 'Abrir pagamento na Meta'; a.target = '_blank'; a.rel = 'noreferrer'; a.href = `https://business.facebook.com/billing_hub/payment_settings?asset_id=${encodeURIComponent(t.account_id)}`
      li.append(b, s, a, g); return li
    }))
    if (!q.length) say('Nenhum pedido esperando Pix.')
  } catch (e) { say(e.message) }
}
$('login').addEventListener('submit', async (ev) => {
  ev.preventDefault(); say('Entrando…')
  try {
    let { deviceId } = await chrome.storage.local.get('deviceId')
    if (!deviceId) { deviceId = `pix-${crypto.randomUUID().slice(0, 18)}`; await chrome.storage.local.set({ deviceId }) }
    const d = await api('/extension-auth/login', { method: 'POST', body: JSON.stringify({ email: $('email').value, password: $('pass').value, workspace_slug: $('wsp').value.trim() || undefined, device_id: deviceId, device_label: 'Pix', extension: 'undercut-pix' }) })
    if (d.needs_workspace) { $('wsp').hidden = false; return say(`Escreva um destes workspaces:\n${d.workspaces.map((w) => w.slug).join('\n')}`) }
    $('pass').value = ''; await chrome.storage.local.set({ key: d.key }); say(''); show()
  } catch (e) { say(e.message) }
})
$('out').addEventListener('click', async () => { await chrome.storage.local.remove('key'); show() })
$('cap').addEventListener('click', async () => {
  $('cap').disabled = true; say('Lendo a tela…')
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!/^https:\/\/([a-z-]+\.)*facebook\.com\//.test(tab?.url || '')) throw new Error('Abra o Pix no site da Meta (facebook.com).')
    const res = (await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: readPix })).map((r) => r.result).filter((r) => r && !r.none)
    if (!res.length) throw new Error('Não achei um código Pix nesta tela.')
    if (res.some((r) => r.error)) throw new Error(res.find((r) => r.error).error)
    if (new Set(res.map((r) => JSON.stringify(r))).size > 1) throw new Error('Há mais de um Pix nesta tela.')
    const d = await api('/pix/capture', { method: 'POST', body: JSON.stringify(res[0]) })
    say(`Guardado: ${d.client_name} · ${brl(res[0].amount)}\nConfira e dê o OK no Undercut.`); list()
  } catch (e) { say(e.message) } finally { $('cap').disabled = false }
})
const META = /^https:\/\/([a-z-]+\.)*facebook\.com\//
const allow = async () => true // permissão do Facebook já vem na instalação (botão flutuante)
async function status() {
  const { recipe, learn, run, lastMessage } = await chrome.storage.local.get(['recipe', 'learn', 'run', 'lastMessage'])
  $('recipe').textContent = learn ? 'Ensinando agora…' : recipe ? `Já aprendi ${recipe.steps.length} passos.` : 'Ainda não aprendi.'
  $('halt').hidden = !learn && !run
  if (lastMessage) { say(lastMessage); chrome.storage.local.remove('lastMessage') }
}
$('learn').addEventListener('click', async () => {
  const amount = Number($('amt').value.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  if (!(amount >= 1)) return say('Escreva o valor que você vai gerar.')
  if (!(await allow())) return say('Preciso da permissão do Facebook para aprender.')
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!META.test(tab?.url || '')) return say('Abra a página de pagamento da conta na Meta antes.')
  const id = ['asset_id', 'act', 'account_id', 'payment_account_id'].map((k) => new URL(tab.url).searchParams.get(k)?.replace('act_', '')).find((v) => /^\d{5,25}$/.test(v || ''))
  if (!id) return say('O endereço desta página não mostra o número da conta. Abra o pagamento da conta e tente de novo.')
  await chrome.storage.local.remove('run')
  await chrome.storage.local.set({ learn: { at: Date.now(), steps: [], amount, tabId: tab.id, startUrl: tab.url.replaceAll(id, '{CONTA}') } })
  await chrome.runtime.sendMessage({ type: 'inject', tabId: tab.id }); window.close()
})
async function start(t) {
  const { recipe } = await chrome.storage.local.get('recipe')
  if (!recipe) return say('Ensine uma vez antes.')
  if (!(await allow())) return say('Preciso da permissão do Facebook.')
  const url = recipe.startUrl.replaceAll('{CONTA}', t.account_id)
  if (!META.test(url)) return say('Endereço aprendido inválido. Ensine de novo.')
  await chrome.storage.local.remove('learn')
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  await chrome.storage.local.set({ run: { account_id: t.account_id, amount: t.amount, step: 0, at: Date.now(), stepAt: Date.now(), tabId: tab.id } })
  await chrome.tabs.update(tab.id, { url, active: true })
}
$('halt').addEventListener('click', async () => { await chrome.storage.local.remove(['learn', 'run']); say('Parado.'); status() })
$('rep').addEventListener('click', async () => {
  const s = await chrome.storage.local.get(['recipe', 'learn', 'run', 'log', 'auto', 'autoLast', 'pixTemplate', 'tried']) // sem a chave
  try { await navigator.clipboard.writeText(pixReport({ version: chrome.runtime.getManifest().version, ...s })); say('Relatório copiado. Cole na conversa.') } catch { say('Não consegui copiar. Tente de novo.') }
})
show(); status()
