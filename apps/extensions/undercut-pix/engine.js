// Undercut PIX — roda na página da Meta só durante "Ensinar" ou "Gerar". Estado em chrome.storage.local.
// Ensinar: grava QUAIS botões você usa (texto do botão). Nunca grava o que é digitado, exceto marcar o campo do valor.
// Gerar: repete os passos e PARA antes do clique que gera o Pix. Na dúvida, para e avisa.
;(() => {
  if (window.__ucPix) return
  window.__ucPix = true
  const CLICK = 'button,a,input[type=radio],input[type=checkbox],label,[role=button],[role=radio],[role=option],[role=menuitem],[role=tab],[role=checkbox],[role=combobox]'
  // Nunca clicado pela extensão: outro meio de pagamento, pagar, remover.
  const FORBIDDEN = /cart[aã]o|cr[eé]dito|d[eé]bito|card\b|paypal|boleto|mercado pago|pagar\b|pague|pay now|fazer pagamento|remover|excluir|apagar|delete|remove|transfer/i
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/\d[\d.,]*/g, '#').slice(0, 90)
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
  const labelOf = (e) => norm(e.getAttribute('aria-label') || e.innerText || (e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('title') || e.getAttribute('placeholder') || '')
  const roleOf = (e) => e.getAttribute('role') || (e.tagName === 'INPUT' ? `input-${e.type}` : e.tagName.toLowerCase())
  const isField = (e) => (e.tagName === 'INPUT' && /^(text|tel|number|search|)$/.test(e.getAttribute('type') || 'text'))
  const sensitive = (e) => e.type === 'password' || /^cc-|card|cvv|cvc|senha|password/i.test(`${e.autocomplete || ''} ${e.name || ''} ${e.id || ''}`)
  const money = (s) => Number(String(s).replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  const accountOfUrl = (u = location.href) => { const q = new URL(u).searchParams; for (const k of ['asset_id', 'act', 'account_id', 'payment_account_id']) { const v = (q.get(k) || '').replace('act_', ''); if (/^\d{5,25}$/.test(v)) return v } return null }
  const get = (k) => chrome.storage.local.get(k).then((r) => r[k])
  const set = (o) => chrome.storage.local.set(o)

  function matches(step) {
    const all = [...document.querySelectorAll(step.type === 'amount' ? 'input' : CLICK)].filter((e) => visible(e) && roleOf(e) === step.role && labelOf(e) === step.label)
    return all.filter((e) => !all.some((o) => o !== e && e.contains(o))) // o mais interno
  }
  function banner(text, tone) {
    let b = document.getElementById('uc-pix-banner')
    if (!b) { b = document.createElement('div'); b.id = 'uc-pix-banner'; b.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:20px;transform:translateX(-50%);max-width:92vw;padding:12px 18px;border-radius:8px;background:#0b0b0c;color:#fff;font:600 14px system-ui;border:2px solid #d7141f;pointer-events:none;white-space:pre-line'; document.documentElement.append(b) }
    if (b.textContent !== text) get('log').then((l) => set({ log: [...(l || []).slice(-29), text] })).catch(() => undefined)
    b.textContent = text
    b.style.borderColor = tone === 'ok' ? '#34d399' : '#d7141f'
  }

  // Só para o relatório: em que página/janela o passo aconteceu e se há outro igual na tela.
  const where = (el, step) => {
    const dlg = el.closest('[role=dialog],dialog')
    const h = dlg && (dlg.getAttribute('aria-label') || dlg.querySelector('h1,h2,h3,[role=heading]')?.innerText)
    return { page: norm(location.host + location.pathname), box: h ? norm(h) : '', same: matches(step).length }
  }

  // ---------- ENSINAR ----------
  document.addEventListener('click', async (ev) => {
    if (!ev.isTrusted && !window.__ucPixTest) return
    const el = ev.target.closest && ev.target.closest(CLICK)
    if (!el || el.closest('#uc-pix-banner')) return
    const step = { type: 'click', role: roleOf(el), label: labelOf(el) }
    const extra = where(el, step) // antes de qualquer espera: o clique pode trocar a tela
    const learn = await get('learn')
    if (!learn || !step.label || sensitive(el)) return
    const last = learn.steps[learn.steps.length - 1]
    if (last && last.type === 'click' && last.role === step.role && last.label === step.label) return
    learn.steps.push({ ...step, ...extra })
    await set({ learn })
  }, true)
  document.addEventListener('change', async (ev) => {
    const el = ev.target
    const learn = await get('learn')
    if (!learn || !isField(el) || sensitive(el) || !(money(el.value) > 0)) return
    // Só o campo do valor: precisa ser exatamente o valor que você disse que ia gerar.
    if (Math.abs(money(el.value) - learn.amount) > 0.004) return
    if (!learn.steps.some((s) => s.type === 'amount')) learn.steps.push({ type: 'amount', role: roleOf(el), label: labelOf(el), ...where(el, { type: 'amount', role: roleOf(el), label: labelOf(el) }) })
    await set({ learn })
  }, true)

  async function learnTick(learn) {
    banner(`Ensinando (${learn.steps.length} passos). Gere o Pix de ${learn.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} como sempre.`)
    const r = readPix()
    if (r.none) return
    const { learn: cur } = await chrome.storage.local.get('learn')
    if (!cur) return
    const fi = cur.steps.map((s) => s.type).lastIndexOf('click')
    if (r.error || fi < 0 || !cur.steps.some((s) => s.type === 'amount')) return banner(r.error || 'Achei o Pix, mas não vi você digitar o valor. Comece a ensinar de novo.')
    await chrome.storage.local.remove('learn')
    await set({ recipe: { startUrl: cur.startUrl, steps: cur.steps.slice(0, fi + 1), savedAt: Date.now() } })
    banner('Aprendi! Na próxima conta, repito os passos e paro antes do clique final.', 'ok')
  }

  // ---------- GERAR ----------
  async function stop(msg) {
    await chrome.storage.local.remove('run')
    await set({ lastMessage: msg })
    banner(msg)
  }
  async function runTick(run) {
    const { recipe } = await chrome.storage.local.get('recipe')
    if (!recipe) return stop('Ainda não aprendi. Use "Ensinar" primeiro.')
    if (accountOfUrl() !== run.account_id) return stop('Parei: esta página não é da conta pedida.')
    if (Date.now() - run.at > 10 * 60_000) return stop('Parei: passou de 10 minutos.')
    const r = readPix()
    if (!r.none) {
      if (run.step < recipe.steps.length - 1) return stop('Parei: já havia um Pix nesta tela antes de terminar os passos.')
      if (r.error) return stop(`Parei: ${r.error}`)
      if (r.account_id !== run.account_id || Math.abs(r.amount - run.amount) > 0.004) return stop('Parei: a conta ou o valor do Pix não é o pedido. Nada foi guardado.')
      await chrome.storage.local.remove('run')
      banner('Guardando no Undercut…')
      const res = await chrome.runtime.sendMessage({ type: 'capture', body: r })
      await set({ lastMessage: res.message })
      return banner(res.message, res.ok ? 'ok' : '')
    }
    const step = recipe.steps[run.step]
    if (!step) return
    const found = matches(step)
    const final = run.step === recipe.steps.length - 1
    if (found.length !== 1) {
      const waited = Date.now() - run.stepAt
      if (waited > 20_000) return stop(found.length ? `Parei: há ${found.length} botões iguais a "${step.label}". Continue você e clique em "Guardar o Pix desta tela".` : `Parei: não achei "${step.label}". A tela da Meta mudou? Ensine de novo.`)
      return banner(`Passo ${run.step + 1} de ${recipe.steps.length}: esperando "${step.label}"…`)
    }
    const el = found[0]
    if (final || (step.type === 'click' && FORBIDDEN.test(step.label))) {
      el.style.outline = '4px solid #d7141f'
      el.scrollIntoView({ block: 'center' })
      banner(final ? `Confira: PIX, conta ${run.account_id} e ${run.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.\nAgora VOCÊ clica em "${step.label}".` : `Este passo é seu: confira e clique em "${step.label}".`)
      if (!el.__ucWatch) { el.__ucWatch = true; el.addEventListener('click', async (ev) => { if (!ev.isTrusted && !window.__ucPixTest) return; const { run: c } = await chrome.storage.local.get('run'); if (c && !final && c.step === run.step) await set({ run: { ...c, step: c.step + 1, stepAt: Date.now() } }) }, { once: true, capture: true }) }
      return
    }
    if (step.type === 'amount') {
      const v = run.amount.toFixed(2).replace('.', ',')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((ok) => setTimeout(ok, 600))
      if (Math.abs(money(el.value) - run.amount) > 0.004) return stop('Parei: o campo não aceitou o valor. Digite você e clique em "Guardar o Pix desta tela".')
    } else el.click()
    await set({ run: { ...run, step: run.step + 1, stepAt: Date.now() } })
  }
  let busy = false
  setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const { learn, run } = await chrome.storage.local.get(['learn', 'run'])
      // Ensinar antigo sem horário: anota agora; some sozinho depois de 10 min.
      if (learn && !learn.at) await set({ learn: { ...learn, at: Date.now() } })
      else if (learn && Date.now() - learn.at > 10 * 60_000) await chrome.storage.local.remove('learn')
      else if (learn) await learnTick(learn)
      else if (run) await runTick(run)
    } catch (e) { /* extensão recarregada: para em silêncio */ } finally { busy = false }
  }, 1000)
})()
