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
    .box{position:absolute;right:0;bottom:62px;width:300px;background:#0b0b0c;color:#ece9e3;border:1px solid #2a2a2e;border-radius:10px;padding:12px;display:none}
    .open .box{display:block}h3{margin:0 0 8px;font-weight:700}p{margin:6px 0;color:#aaa}
    input{width:100%;height:32px;border:1px solid #2a2a2e;border-radius:5px;background:#111113;color:#fff;padding:0 8px;margin:4px 0}
    button.b{width:100%;margin-top:6px;border:0;border-radius:5px;padding:9px;background:#d7141f;color:#fff;font-weight:600;cursor:pointer}
    button.g{background:#1f1f22}#msg{white-space:pre-line;color:#fcd34d}</style>
    <div class="wrap"><div class="box">
      <h3>Undercut · PIX</h3><p id="acc"></p>
      <div id="idle"><input id="amt" inputmode="decimal" placeholder="Valor que vou gerar (ex.: 60,00)"><button class="b" id="start">Aprender: gravar como gero o Pix</button></div>
      <div id="on"><p>Gravando. Gere o Pix normalmente até aparecer o código. Depois clique em Terminar.</p><button class="b" id="stop">Terminar e montar relatório</button></div>
      <div id="done"><button class="b" id="copy">Copiar relatório</button><button class="b g" id="down">Baixar relatório (.txt)</button><button class="b g" id="again">Aprender de novo</button></div>
      <button class="b g" id="grab">Guardar o Pix desta tela no Undercut</button>
      <p id="msg"></p></div><button class="fab" title="Undercut · PIX">PIX<i></i></button></div>`
  const $ = (id) => root.getElementById(id)
  const wrap = root.querySelector('.wrap')
  root.querySelector('.fab').addEventListener('click', () => { wrap.classList.toggle('open'); paint() })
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
    const r = typeof readPix === 'function' ? readPix() : { none: true }
    if (r.none) return say('Não achei um código Pix nesta tela.')
    if (r.error) return say(r.error)
    const res = await chrome.runtime.sendMessage({ type: 'capture', body: r })
    say(res.message)
  })

  // ---------- gravação ----------
  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.data?.source !== 'uc-pix-hook') return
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
    const dlg = el.closest('[role=dialog]')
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
