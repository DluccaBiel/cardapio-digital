// Roda DENTRO da página da Meta só quando você clica. Só lê. Na dúvida (mais de um código, valor ou conta), recusa.
function readPix() {
  const RE = /00020\d[\s\S]{40,560}?6304[0-9A-Fa-f]{4}/g
  const clean = (s) => s.replace(/[\r\n\t]/g, '')
  const hits = []
  // Só o que está na tela: scripts e elementos escondidos não contam.
  const shown = (e) => e && !e.closest('script,style,noscript,template') && e.getClientRects().length > 0
  const look = (el, text) => { if (!shown(el)) return; for (const m of clean(text || '').match(RE) || []) hits.push({ el, code: m }) }
  document.querySelectorAll('input,textarea').forEach((e) => look(e, e.value))
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) if (walk.currentNode.nodeValue.includes('00020')) look(walk.currentNode.parentElement, walk.currentNode.parentElement.textContent)
  document.querySelectorAll('[data-clipboard-text],[value^="00020"]').forEach((e) => look(e, e.getAttribute('data-clipboard-text') || e.getAttribute('value')))
  const codes = [...new Set(hits.map((h) => h.code))]
  if (codes.length === 0) return { none: true }
  if (codes.length > 1) return { error: 'Há mais de um Pix nesta tela. Feche os outros e tente de novo.' }
  const url = new URL(location.href)
  const fromUrl = ['asset_id', 'act', 'account_id', 'payment_account_id'].map((k) => url.searchParams.get(k)).find((v) => v && /^(act_)?\d{5,25}$/.test(v))
  let el = hits[0].el
  while (el && el !== document.body) {
    const text = (el.innerText || '').replace(/\s+/g, ' ').split(codes[0]).join(' ')
    const values = [...new Set((text.match(/R\$\s?[\d.]+,\d{2}/g) || []).map((v) => v.replace(/\s/g, '')))]
    const ids = [...new Set(text.match(/(?<!\d)\d{12,18}(?!\d)/g) || [])]
    // O número da conta precisa estar VISÍVEL na tela do Pix (o endereço só confirma, nunca substitui).
    if (values.length === 1 && ids.length > 0) {
      const urlId = fromUrl ? fromUrl.replace('act_', '') : null
      if (ids.length > 1) return { error: 'Há mais de um número de conta nesta tela.' }
      if (ids.length === 1 && urlId && ids[0] !== urlId) return { error: 'O número da conta na tela é diferente do endereço da página.' }
      return { code: codes[0], account_id: ids[0], amount: Number(values[0].replace('R$', '').replace(/\./g, '').replace(',', '.')) }
    }
    if (values.length > 1) return { error: 'Há mais de um valor perto do Pix. Use "Colar um Pix" no Undercut.' }
    el = el.parentElement
  }
  return { error: 'Não achei o valor e o número da conta. Use "Colar um Pix" no Undercut.' }
}
