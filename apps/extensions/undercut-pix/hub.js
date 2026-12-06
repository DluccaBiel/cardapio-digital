// Roda na tela "Abastecimento PIX" do Undercut. Só LÊ a tela: quando aparece pedido em
// "2. Esperando o Pix da Meta", avisa a extensão para começar na hora (sem esperar o relógio de 1 min).
// Não clica em nada do Undercut e nunca envia nada ao WhatsApp — o envio continua só com o seu OK no ponto 1.
;(() => {
  if (window.top !== window || window.__ucPixHub) return
  window.__ucPixHub = true
  let last = 0, lastAt = 0
  const waiting = () => {
    const h = [...document.querySelectorAll('h1,h2,h3,h4')].find((e) => /Esperando o Pix da Meta/i.test(e.textContent || ''))
    const m = h && /\((\d+)\)/.exec(h.textContent || '')
    return m ? Number(m[1]) : 0
  }
  const check = () => {
    if (!/\/abastecimento-pix(\/|$)/.test(location.pathname)) return
    const n = waiting()
    // Avisa quando surge pedido novo, ou de novo a cada 2 min enquanto houver pedido parado.
    if (n > 0 && (n > last || Date.now() - lastAt > 120_000)) {
      lastAt = Date.now()
      chrome.runtime.sendMessage({ type: 'kick' }).catch(() => undefined)
    }
    last = n
  }
  new MutationObserver(() => { clearTimeout(window.__ucPixHubT); window.__ucPixHubT = setTimeout(check, 800) }).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  setInterval(check, 15_000)
  check()
})()
