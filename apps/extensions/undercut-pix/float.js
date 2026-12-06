// Botão flutuante na Meta: Aprender (grava cliques + formato dos pedidos) → relatório para baixar/copiar.
// Também "Guardar o Pix desta tela". Shadow DOM fechado: o site não lê o painel.
;(() => {
  if (window.__ucPixFloat || window.top !== window) return
  window.__ucPixFloat = true
  const CLICK = 'button,a,input[type=radio],input[type=checkbox],label,[role=button],[role=radio],[role=option],[role=menuitem],[role=tab],[role=checkbox],[role=combobox],[role=link]'
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/\d[\d.,]*/g, '#').slice(0, 90)
  const accountOfUrl = () => { const q = new URL(location.href).searchParams; for (const k of ['act', 'asset_id', 'account_id', 'payment_account_id']) { const v = (q.get(k) || '').replace('act_', ''); if (/^\d{5,25}$/.test(v)) return v } return null }
  const money = (s) => Number(String(s).replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  const get = async () => (await chrome.storage.local.get('study')).study || null
  const put = (study) => chrome.storage.local.set({ study })
  const ctl = (s) => window.postMessage({ source: 'uc-pix-ctl', on: Boolean(s), account: s?.account, amount: s?.amount }, location.origin)

  // ---------- painel ----------
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483646'
  const root = host.attachShadow({ mode: 'closed' })
  window.__ucPixRoot = root // só no mundo da extensão (o site não enxerga): usado pelo teste automático
  root.innerHTML = `<style>
    *{box-sizing:border-box;font:13px/1.4 system-ui,sans-serif}
    .fab{width:52px;height:52px;border-radius:50%;border:0;background:#d7141f;color:#fff;font-weight:800;font-size:15px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.35);position:relative}
    .fab i{position:absolute;top:4px;right:4px;width:11px;height:11px;border-radius:50%;background:#34d399;display:none}
    .rec .fab i{display:block;background:#ff3b47;animation:b 1s infinite}@keyframes b{50%{opacity:.25}}
    .box{position:absolute;right:0;bottom:62px;width:320px;max-height:78vh;overflow:auto;background:#0b0b0c;color:#ece9e3;border:1px solid #2a2a2e;border-radius:10px;padding:12px;display:none}
    .open .box{display:block}h3{margin:0 0 8px;font-weight:700}p{margin:6px 0;color:#aaa}
    input{width:100%;height:32px;border:1px solid #2a2a2e;border-radius:5px;background:#111113;color:#fff;padding:0 8px;margin:4px 0}
    button.b{width:100%;margin-top:6px;border:0;border-radius:5px;padding:9px;background:#d7141f;color:#fff;font-weight:600;cursor:pointer}
    button.g{background:#1f1f22}#msg{white-space:pre-line;color:#fcd34d}</style>
    <div class="wrap"><div class="box">
      <h3>Undercut · PIX</h3><p id="acc"></p>
      <div id="idle"><input id="amt" inputmode="decimal" placeholder="Valor que vou gerar (ex.: 60,00)"><button class="b" id="start">Aprender: gravar como gero o Pix</button></div>
      <div id="on"><p>Gravando. Gere o Pix normalmente até aparecer o código. Depois clique em Terminar.</p><button class="b" id="stop">Terminar e montar relatório</button></div>
      <div id="done"><button class="b" id="copy">Copiar relatório</button><button class="b g" id="down">Baixar relatório (.txt)</button><button class="b g" id="again">Aprender de novo</button></div>
      <label style="display:flex;gap:8px;align-items:center;margin:10px 0 0"><input type="checkbox" id="auto" style="width:auto;height:auto;margin:0"> Coletar o Pix sozinho (a cada minuto)</label><p id="last" style="font-size:11px"></p>
      <h3 style="margin-top:12px">Fila do Undercut</h3><div id="queue"><p>Carregando…</p></div>
      <button class="b" id="all" hidden>Gerar Pix de todos</button>
      <button class="b g" id="diag">Copiar diagnóstico</button>
      <button class="b g" id="grab">Guardar o Pix desta tela no Undercut</button>
      <p id="msg"></p></div><button class="fab" title="Undercut · PIX">PIX<i></i></button></div>`
  const $ = (id) => root.getElementById(id)
  const wrap = root.querySelector('.wrap')
  root.querySelector('.fab').addEventListener('click', () => { wrap.classList.toggle('open'); paint(); if (wrap.classList.contains('open')) loadQueue() })
  const say = (t) => { $('msg').textContent = t || '' }

  async function paint() {
    const s = await get()
    const acc = accountOfUrl()
    $('acc').textContent = acc ? `Conta aberta: ${acc}` : 'Abra uma conta (o endereço precisa ter act=).'
    wrap.classList.toggle('rec', Boolean(s?.on))
    $('idle').style.display = !s ? 'block' : 'none'
    $('on').style.display = s?.on ? 'block' : 'none'
    $('done').style.display = s && !s.on ? 'block' : 'none'
  }
  async function report() {
    const s = await get()
    return s ? pixStudyReport(s, chrome.runtime.getManifest().version) : ''
  }
  $('start').addEventListener('click', async () => {
    const amount = money($('amt').value)
    const account = accountOfUrl()
    if (!account) return say('Abra a conta no Gerenciador (endereço com act=).')
    if (!(amount >= 1)) return say('Escreva o valor que você vai gerar.')
    const s = { on: true, account, amount, startedAt: Date.now(), clicks: [], pages: [norm(location.host + location.pathname)], net: [] }
    await put(s)
    ctl(s)
    say('')
    paint()
  })
  $('stop').addEventListener('click', async () => {
    const s = await get()
    if (!s) return
    s.on = false
    s.endedAt = Date.now()
    const r = typeof readPix === 'function' ? readPix() : { none: true }
    s.pixSeen = !r.none && !r.error
    s.pixScreen = r.none ? 'não achei código Pix na tela' : r.error ? r.error : 'achei o código, a conta e o valor na tela'
    await put(s)
    ctl(null)
    paint()
    say('Relatório pronto. Copie ou baixe e mande na conversa.')
  })
  $('copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(await report()); say('Copiado.') } catch { say('Não consegui copiar. Use Baixar.') } })
  $('down').addEventListener('click', async () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([await report()], { type: 'text/plain;charset=utf-8' }))
    a.download = `relatorio-pix-undercut-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`
    root.append(a)
    a.click()
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 2000)
  })
  $('again').addEventListener('click', async () => { await chrome.storage.local.remove('study'); paint(); say('') })
  $('grab').addEventListener('click', async () => {
    if (lastSeen) {
      const res = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: lastSeen.payer, amount: lastSeen.cents / 100, code: lastSeen.code, expires_at: lastSeen.expires } })
      return say(res.message)
    }
    const r = typeof readPix === 'function' ? readPix() : { none: true }
    if (r.none) return say('Não achei um código Pix nesta tela.')
    if (r.error) return say(r.error)
    const res = await chrome.runtime.sendMessage({ type: 'capture', body: r })
    say(res.message)
  })

  // ---------- gerar pelo pedido da Meta (só PIX) ----------
  // Molde visto no relatório de 04/12/2026. Ao gerar um Pix pela tela, a extensão reaprende sozinha.
  const DEFAULT_TEMPLATE = { docId: '28901527459549962', name: 'BillingThirdPartyAddFundsStateInitMutation', fmt: 2, vars: { input: {
    actor_id: '{ATOR}', billable_account_payment_legacy_account_id: '{CONTA}', client_mutation_id: '{N}', credential_id: 'platformized_ebanx_pix_BR',
    draft_auto_reload_info: null, intent: 'SB_FUNDING', lpm_additional_data: {}, network_id: 'platformized_ebanx_pix_BR', payment_amount: { amount: '{VALOR}', currency: 'BRL' },
    payment_credential_provider: 'ebanx_direct', payment_credential_type: 'ALTPAY', platform_trust_token: null, save_lpm_for_recurring: false,
    upl_logging_data: { billing_notification_id: '', context: 'billingthirdparty', credential_id: 'platformized_ebanx_pix_BR', credential_type: 'ALT_PAY', entry_point: 'BILLING_HUB',
      external_flow_id: '{UPL}', target_name: 'BillingThirdPartyAddFundsStateInitMutation', user_session_id: '{UPL}', wizard_config_name: 'THIRD_PARTY_ADD_FUNDS_SUB_CONFIG',
      wizard_name: 'ADD_FUNDS_EP', wizard_screen_name: 'add_funds_landing_state_display', wizard_session_id: '{UPL_WIZ}' } } } }
  const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const crcOk = (c) => { const m = /6304([0-9A-F]{4})$/i.exec(c); if (!m) return false; let x = 0xffff; for (const ch of c.slice(0, -4)) { x ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) x = x & 0x8000 ? ((x << 1) ^ 0x1021) & 0xffff : (x << 1) & 0xffff } return x.toString(16).toUpperCase().padStart(4, '0') === m[1].toUpperCase() }
  let queue = []
  let running = false
  function ask(item) {
    const id = Math.random().toString(36).slice(2)
    return new Promise(async (ok) => {
      const { pixTemplate } = await chrome.storage.local.get('pixTemplate')
      const done = (e) => { if (e.source === window && e.data?.source === 'uc-pix-result' && e.data.id === id) { window.removeEventListener('message', done); ok(e.data) } }
      window.addEventListener('message', done)
      setTimeout(() => { window.removeEventListener('message', done); ok({ ok: false, error: 'A Meta demorou demais.' }) }, 45_000)
      window.postMessage({ source: 'uc-pix-run', id, account: item.account_id, amount: item.amount, template: pixTemplate || DEFAULT_TEMPLATE }, location.origin)
    })
  }
  /** Gera o Pix de um pedido, confere e guarda no Undercut. Nunca troca de meio de pagamento. */
  const generateOne = async (item) => {
    const r = await generateOneR(item)
    return r.screen ? `${item.client_name}: esta conta usa outra tela do Pix. Deixe a coleta automática ligada (ela segue a tela sozinha).` : r.line
  }
  async function generateOneR(item) {
    const r = await ask(item)
    // Recusa da Meta (nada foi criado): a conta usa outro caminho → a extensão segue a tela sozinha.
    if (!r.ok) return { line: `${item.client_name}: ${r.error}`, screen: Boolean(r.refused) }
    return { line: await finishOne(item, r) }
  }
  async function finishOne(item, r) {
    if (r.payer && r.payer !== String(item.account_id)) return `${item.client_name}: a Meta devolveu outra conta. Nada foi guardado.`
    if (r.cents != null && Math.round(item.amount * 100) !== r.cents) return `${item.client_name}: a Meta devolveu outro valor. Nada foi guardado.`
    if (r.code) {
      if (!r.code.startsWith('000201') || !crcOk(r.code)) return `${item.client_name}: código Pix inválido. Nada foi guardado.`
      const res = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: String(item.account_id), amount: item.amount, code: r.code, expires_at: r.expires } })
      return res.ok ? `${item.client_name}: Pix de ${brl(item.amount)} guardado ✓` : `${item.client_name}: ${res.message}`
    }
    if (r.link) {
      const res = await chrome.runtime.sendMessage({ type: 'openPix', url: r.link, account_id: String(item.account_id), amount: item.amount, client_name: item.client_name })
      return res.ok ? `${item.client_name}: a Meta abriu outra tela. Vou ler o código lá…` : `${item.client_name}: ${res.message}`
    }
    return `${item.client_name}: a Meta não devolveu código nem tela do Pix.`
  }
  async function loadQueue() {
    const r = await chrome.runtime.sendMessage({ type: 'queue' })
    const box = $('queue')
    box.replaceChildren()
    if (!r.ok) { const p = document.createElement('p'); p.textContent = r.message; box.append(p); $('all').hidden = true; return }
    queue = r.items
    if (!queue.length) { const p = document.createElement('p'); p.textContent = 'Nenhum pedido esperando Pix.'; box.append(p) }
    for (const it of queue) {
      const row = document.createElement('div')
      row.style.cssText = 'border:1px solid #222225;border-radius:6px;padding:7px;margin:5px 0'
      const t = document.createElement('div'); t.textContent = `${it.client_name} · ${brl(it.amount)}`; t.style.fontWeight = '600'
      const s = document.createElement('p'); s.textContent = `Conta ${it.account_id}`; s.style.margin = '2px 0'
      const b = document.createElement('button'); b.className = 'b'; b.textContent = 'Gerar Pix'
      b.addEventListener('click', async () => { if (running) return; running = true; b.disabled = true; say('Gerando…'); say(await generateOne(it)); running = false; loadQueue() })
      row.append(t, s, b)
      box.append(row)
    }
    $('all').hidden = queue.length < 2
    $('all').textContent = `Gerar Pix de todos (${queue.length}) · ${brl(queue.reduce((x, i) => x + i.amount, 0))}`
  }
  // Coleta automática (o background manda a fila; aqui só dá para gerar quando a sessão da página já carregou).
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type !== 'autoGenerate') return
    ;(async () => {
      if (running) return { retry: true }
      const probe = await ask({ account_id: '0', amount: 0, client_name: '' }).catch(() => null)
      if (probe && /sessão/.test(probe.error || '')) return { retry: true }
      running = true
      const lines = [], screen = []
      try {
        for (const it of msg.items) { const r = await generateOneR(it); if (r.screen) screen.push(it); else lines.push(r.line); await new Promise((ok) => setTimeout(ok, 2500)) }
      } finally { running = false }
      say(`Coleta automática:\n${lines.join('\n')}`)
      return { lines, screen }
    })().then(reply)
    return true
  })
  $('auto').addEventListener('change', async (e) => { await chrome.storage.local.set({ auto: e.target.checked }); say(e.target.checked ? 'Coleta automática ligada.' : 'Coleta automática desligada.') })
  chrome.storage.local.get(['auto', 'autoLast']).then(({ auto = true, autoLast }) => {
    $('auto').checked = auto
    if (autoLast) $('last').textContent = `Última coleta ${new Date(autoLast.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}: ${autoLast.lines.join(' · ')}`
  })

  $('diag').addEventListener('click', async () => {
    const s = await chrome.storage.local.get(['recipe', 'learn', 'run', 'log', 'auto', 'autoLast', 'pixTemplate', 'tried'])
    try { await navigator.clipboard.writeText(pixReport({ version: chrome.runtime.getManifest().version, ...s })); say('Diagnóstico copiado. Cole na conversa.') } catch { say('Não consegui copiar.') }
  })
  $('all').addEventListener('click', async () => {
    if (running) return
    running = true
    $('all').disabled = true
    const lines = []
    for (const it of [...queue]) {
      say(`${lines.join('\n')}\nGerando ${it.client_name}…`)
      lines.push(await generateOne(it))
      await new Promise((ok) => setTimeout(ok, 2500)) // ritmo de pessoa: não martela a Meta
    }
    say(`${lines.join('\n')}\nConfira e dê o OK no Undercut.`)
    $('all').disabled = false
    running = false
    loadQueue()
  })

  // ---------- Pix gerado por você pela tela ----------
  // A Meta não escreve o código na tela (só no botão "Copiar código"): pegamos da resposta dela.
  let lastSeen = null
  async function onSeen(s) {
    if (!s.code || !s.code.startsWith('000201') || !crcOk(s.code) || !s.payer || s.cents == null) return
    lastSeen = s
    const r = await chrome.runtime.sendMessage({ type: 'queue' })
    const item = r.ok ? r.items.find((i) => String(i.account_id) === s.payer && Math.round(i.amount * 100) === s.cents) : null
    if (!item) return say(`Pix de ${brl(s.cents / 100)} visto. Não há pedido igual no Undercut: use "Guardar o Pix desta tela" para criar um.`)
    const res = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: s.payer, amount: s.cents / 100, code: s.code, expires_at: s.expires } })
    say(res.ok ? `${item.client_name}: Pix de ${brl(s.cents / 100)} guardado ✓ Confira e dê o OK no Undercut.` : `${item.client_name}: ${res.message}`)
    loadQueue()
  }

  // ---------- gravação ----------
  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.data?.source !== 'uc-pix-hook') return
    if (e.data.seen) return onSeen(e.data.seen)
    if (e.data.template) {
      const t = e.data.template
      const cred = JSON.stringify([t.vars?.input?.credential_id, t.vars?.input?.network_id])
      if (/^\d{5,25}$/.test(t.docId) && /pix/i.test(cred) && !/card|cart|boleto|credit/i.test(cred)) await chrome.storage.local.set({ pixTemplate: t })
      return
    }
    const s = await get()
    if (!s?.on) return
    s.net = [...s.net, e.data.entry].slice(-80)
    await put(s)
  })
  document.addEventListener('click', async (ev) => {
    if (!ev.isTrusted && !window.__ucPixTest) return
    const el = ev.target.closest && ev.target.closest(CLICK)
    if (!el || ev.composedPath().includes(host)) return
    const s = await get()
    if (!s?.on) return
    const dlg = el.closest('[role=dialog],dialog')
    const box = dlg && (dlg.getAttribute('aria-label') || dlg.querySelector('h1,h2,h3,[role=heading]')?.innerText)
    s.clicks = [...s.clicks, { at: Date.now(), label: norm(el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || ''), role: el.getAttribute('role') || el.tagName.toLowerCase(), box: box ? norm(box) : '', page: norm(location.host + location.pathname) }].slice(-60)
    await put(s)
  }, true)
  document.addEventListener('change', async (ev) => {
    const el = ev.target
    const s = await get()
    if (!s?.on || el.tagName !== 'INPUT' || el.type === 'password' || /cc-|card|cvv|senha/i.test(`${el.autocomplete} ${el.name}`)) return
    const typed = Math.abs(money(el.value) - s.amount) < 0.005 ? '{VALOR}' : 'outro texto'
    s.clicks = [...s.clicks, { at: Date.now(), label: `digitou ${typed} em "${norm(el.getAttribute('aria-label') || el.placeholder || el.name)}"`, role: 'campo', page: norm(location.host + location.pathname) }].slice(-60)
    await put(s)
  }, true)
  let lastPage = location.pathname
  setInterval(async () => {
    if (location.pathname === lastPage) return
    lastPage = location.pathname
    const s = await get()
    if (s?.on) { s.pages = [...s.pages, norm(location.host + location.pathname)].slice(-30); await put(s) }
  }, 800)
  get().then((s) => { if (s?.on && s.account) ctl(s) })
  document.documentElement.append(host)
  paint()
})()
