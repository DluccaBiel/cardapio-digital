// Tela do Pix (EBANX ou dLocal) aberta pela extensão: lê o código Pix e guarda para a conta e o valor que ABRIRAM esta aba.
// Só age em abas que a própria extensão abriu (o background lembra qual conta cada aba representa).
;(async () => {
  if (window.top !== window) return
  // A extensão anota a conta logo depois de abrir a aba: pergunta de novo por alguns segundos.
  let p = null
  for (let i = 0; i < 10 && !p; i++) {
    p = await chrome.runtime.sendMessage({ type: 'pendingForMe' })
    if (!p) await new Promise((ok) => setTimeout(ok, 500))
  }
  if (!p) return
  const RE = /00020\d[\s\S]{40,560}?6304[0-9A-Fa-f]{4}/g
  const shown = (e) => e && !e.closest('script,style,noscript,template') && e.getClientRects().length > 0
  const banner = document.createElement('div')
  banner.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:20px;transform:translateX(-50%);padding:12px 18px;border-radius:8px;background:#0b0b0c;color:#fff;font:600 14px system-ui;border:2px solid #d7141f;white-space:pre-line'
  const say = (t) => { banner.textContent = `Undercut PIX · ${p.client_name}\n${t}`; document.documentElement.append(banner) }
  say('Procurando o código Pix…')
  const crcOk = (c) => { const m = /6304([0-9A-F]{4})$/i.exec(c); if (!m) return false; let x = 0xffff; for (const ch of c.slice(0, -4)) { x ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) x = x & 0x8000 ? ((x << 1) ^ 0x1021) & 0xffff : (x << 1) & 0xffff } return x.toString(16).toUpperCase().padStart(4, '0') === m[1].toUpperCase() }
  const money = (s) => Number(String(s).replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  for (let i = 0; i < 90; i++) {
    const codes = new Set()
    document.querySelectorAll('input,textarea').forEach((e) => shown(e) && (e.value.replace(/[\r\n\t]/g, '').trim().match(RE) || []).forEach((c) => codes.add(c)))
    // dLocal: o código só existe no botão "Copiar código" (data-clipboard-text).
    document.querySelectorAll('button[data-clipboard-text]').forEach((e) => shown(e) && (e.getAttribute('data-clipboard-text').replace(/[\r\n\t]/g, '').trim().match(RE) || []).forEach((c) => codes.add(c)))
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) if (w.currentNode.nodeValue.includes('00020') && shown(w.currentNode.parentElement)) (w.currentNode.parentElement.textContent.replace(/[\r\n\t]/g, '').match(RE) || []).forEach((c) => codes.add(c))
    if (codes.size > 1) return say('Há mais de um código nesta tela. Copie e use "Colar um Pix" no Undercut.')
    if (codes.size === 1) {
      const values = [...new Set((document.body.innerText.match(/R\$\s?\d[\d.]*(?:,\d{2})?/g) || []).map(money))]
      if (values.length && !values.some((v) => Math.abs(v - p.amount) < 0.005)) return say('O valor desta tela não é o pedido. Nada foi guardado.')
      const code = [...codes][0]
      if (!crcOk(code)) return say('O código desta tela está incompleto. Copie e use "Colar um Pix" no Undercut.')
      const r = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: p.account_id, amount: p.amount, code } })
      await chrome.runtime.sendMessage({ type: 'pendingDone', line: r.message })
      return say(r.message)
    }
    await new Promise((ok) => setTimeout(ok, 1000))
  }
  say('Não achei o código Pix nesta tela. Copie e use "Colar um Pix" no Undercut.')
})()
