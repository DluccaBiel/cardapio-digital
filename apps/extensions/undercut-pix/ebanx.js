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
  // Falha: conta ao background (que fecha a janela e avisa o Undercut). Fica na tela por 1 min para quem estiver olhando.
  const fail = async (t, used = false) => { say(t); await chrome.runtime.sendMessage({ type: 'pendingDone', line: t, failed: true, used, keep: used ? 4000 : 60_000 }).catch(() => undefined) }
  say('Procurando o código Pix…')
  const crcOk = (c) => { const m = /6304([0-9A-F]{4})$/i.exec(c); if (!m) return false; let x = 0xffff; for (const ch of c.slice(0, -4)) { x ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) x = x & 0x8000 ? ((x << 1) ^ 0x1021) & 0xffff : (x << 1) & 0xffff } return x.toString(16).toUpperCase().padStart(4, '0') === m[1].toUpperCase() }
  // "R$ 1.500,00", "R$ 150.00" (EBANX) e "1,500.00": o separador seguido de 2 dígitos no fim é o dos centavos.
  const money = (s) => { const t = String(s).replace(/[^\d.,]/g, ''); const m = /[.,](\d{2})$/.exec(t); return Number((m ? t.slice(0, -3) : t).replace(/[.,]/g, '') + (m ? `.${m[1]}` : '')) }
  for (let i = 0; i < 180; i++) { // até 3 min: em janela minimizada a EBANX/dLocal carrega devagar
    const codes = new Set()
    document.querySelectorAll('input,textarea').forEach((e) => shown(e) && (e.value.replace(/[\r\n\t]/g, '').trim().match(RE) || []).forEach((c) => codes.add(c)))
    // dLocal: o código só existe no botão "Copiar código" (data-clipboard-text).
    document.querySelectorAll('button[data-clipboard-text]').forEach((e) => shown(e) && (e.getAttribute('data-clipboard-text').replace(/[\r\n\t]/g, '').trim().match(RE) || []).forEach((c) => codes.add(c)))
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) if (w.currentNode.nodeValue.includes('00020') && shown(w.currentNode.parentElement)) (w.currentNode.parentElement.textContent.replace(/[\r\n\t]/g, '').match(RE) || []).forEach((c) => codes.add(c))
    if (codes.size > 1) return fail('Há mais de um código nesta tela. Pix gerado: copie e use "Colar um Pix" no Undercut.')
    if (codes.size === 1) {
      const values = [...new Set((document.body.innerText.match(/R\$\s?\d[\d.,]*\d/g) || []).map(money))]
      if (values.length && !values.some((v) => Math.abs(v - p.amount) < 0.005)) return fail('O valor desta tela não é o pedido. Pix gerado, mas nada foi guardado.')
      const code = [...codes][0]
      if (!crcOk(code)) return fail('O código desta tela está incompleto. Pix gerado: copie e use "Colar um Pix" no Undercut.')
      const r = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: p.account_id, amount: p.amount, code } })
      // Código já usado = Pix pendente antigo, já enviado num abastecimento anterior: o background marca o link e procura outro.
      if (!r?.ok) return fail(`Pix gerado, mas o Undercut não guardou: ${r?.message || 'sem resposta'}`, /já foi usado/i.test(r?.message || ''))
      await chrome.runtime.sendMessage({ type: 'pendingDone', line: r.message })
      return say(r.message)
    }
    await new Promise((ok) => setTimeout(ok, 1000))
  }
  fail('Não achei o código Pix na tela da EBANX/dLocal. Pode ter gerado um Pix: confira em Pagamentos no Gerenciador.')
})()
