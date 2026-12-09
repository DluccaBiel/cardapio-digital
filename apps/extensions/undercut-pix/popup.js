// Ícone da extensão: login, fila, última rodada e "Gerar agora". A geração em si roda no background (sem botão na página).
const HUB = 'https://undercuthub.vercel.app'
const $ = (id) => document.getElementById(id)
const say = (t) => { $('msg').textContent = t || '' }
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
async function api(path, opts = {}) {
  const { key } = await chrome.storage.local.get('key')
  const r = await fetch(`${HUB}/api/v1${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) } })
  const j = await r.json().catch(() => null)
  if (r.status === 401 && key) { await chrome.storage.local.remove('key'); show() }
  if (!r.ok) throw new Error(j?.error?.message || `Erro ${r.status}`)
  return j.data
}
async function show() {
  const { key, auto = true } = await chrome.storage.local.get(['key', 'auto'])
  $('login').hidden = Boolean(key); $('app').hidden = !key
  $('dot').classList.toggle('on', Boolean(key && auto)); $('dotTxt').textContent = !key ? 'sem login' : auto ? 'automática' : 'pausada'
  $('auto').checked = auto
  if (key) { list(); last() }
}
async function last() {
  const { autoLast } = await chrome.storage.local.get('autoLast')
  $('last').textContent = autoLast ? `${hhmm(autoLast.at)} · ${autoLast.lines.length ? autoLast.lines.join('\n') : 'nada para gerar'}` : 'Ainda não rodou.'
}
async function list() {
  try {
    const q = await api('/pix/queue')
    $('list').replaceChildren(...q.map((t) => {
      const li = document.createElement('li'), a = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small'), v = document.createElement('b')
      b.textContent = t.client_name; s.textContent = t.account_name; v.textContent = brl(t.amount)
      a.append(b, s); li.append(a, v); return li
    }))
    if (!q.length) { const li = document.createElement('li'); li.textContent = 'Nenhum pedido esperando. ✓'; li.style.color = '#8e8a86'; $('list').append(li) }
  } catch (e) { say(e.message) }
}
$('login').addEventListener('submit', async (ev) => {
  ev.preventDefault(); say('Entrando…')
  try {
    let { deviceId } = await chrome.storage.local.get('deviceId')
    if (!deviceId) { deviceId = `pix-${crypto.randomUUID().slice(0, 18)}`; await chrome.storage.local.set({ deviceId }) }
    const d = await api('/extension-auth/login', { method: 'POST', body: JSON.stringify({ email: $('email').value, password: $('pass').value, workspace_slug: $('wsp').value.trim() || undefined, device_id: deviceId, device_label: 'Pix', extension: 'undercut-pix' }) })
    if (d.needs_workspace) { $('wsp').hidden = false; return say(`Escreva um destes workspaces:\n${d.workspaces.map((w) => w.slug).join('\n')}`) }
    $('pass').value = ''; await chrome.storage.local.set({ key: d.key, routes: {}, retryAt: {} }); say(''); show()
    chrome.runtime.sendMessage({ type: 'runNow' }).catch(() => undefined)
  } catch (e) { say(e.message) }
})
$('out').addEventListener('click', async () => { await chrome.storage.local.remove(['key', 'routes', 'retryAt', 'autoLast']); show() })
$('auto').addEventListener('change', async (e) => { await chrome.storage.local.set({ auto: e.target.checked }); show() })
$('now').addEventListener('click', async () => {
  $('now').disabled = true; say('Gerando… pode fechar esta janela, continua sozinha.')
  const r = await chrome.runtime.sendMessage({ type: 'runNow' }).catch(() => null)
  $('now').disabled = false
  say(r === 'já rodando' ? 'Já está gerando. Aguarde a rodada terminar.' : r === 'nada novo' ? 'Nada esperando o Pix.' : '')
  list(); last()
})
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
$('rep').addEventListener('click', async () => {
  const s = await chrome.storage.local.get(['log', 'auto', 'autoLast', 'pixTemplate', 'retryAt', 'routes']) // sem a chave
  try { await navigator.clipboard.writeText(pixReport({ version: chrome.runtime.getManifest().version, ...s, tried: s.retryAt })); say('Diagnóstico copiado. Cole na conversa.') } catch { say('Não consegui copiar.') }
})
chrome.storage.onChanged.addListener((c) => { if (c.autoLast) last() })
show()
