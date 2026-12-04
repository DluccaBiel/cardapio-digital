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
