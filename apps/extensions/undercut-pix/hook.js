// Roda DENTRO da página da Meta (MAIN world).
// 1) APRENDER: só com "Aprender" ligado, guarda o FORMATO dos pedidos (nada de tokens, nomes, contas, valores, código).
// 2) GERAR: quando você clica "Gerar Pix", repete o pedido da própria Meta que cria o Pix, SEMPRE com o meio PIX,
//    usando a sessão desta aba. Os campos de sessão ficam só na memória desta página: nunca saem dela.
;(() => {
  if (window.__ucPixHook) return
  window.__ucPixHook = true
  let rec = null // { account, amount } durante o Aprender
  const session = {} // campos de sessão do último pedido GraphQL da própria Meta (memória desta aba)
  const SESSION_SKIP = /^(doc_id|variables|fb_api_req_friendly_name|fb_api_caller_class|server_timestamps|fb_api_analytics_tags)$/
  const PIX_MUTATION = /AddFunds.*Mutation/
  // Respostas que podem trazer o Pix RECÉM-criado (não a lista de pendentes antigos).
  const FRESH = /^(?!.*Pending).*(AddFunds|Pix|ThirdParty|Payment).*Mutation/i

  window.addEventListener('message', (e) => {
    if (e.source !== window) return
    if (e.data?.source === 'uc-pix-ctl') rec = e.data.on ? { account: String(e.data.account || ''), amount: Number(e.data.amount) || 0 } : null
    if (e.data?.source === 'uc-pix-run') generate(e.data).then((r) => window.postMessage({ source: 'uc-pix-result', id: e.data.id, ...r }, location.origin))
    if (e.data?.source === 'uc-pix-popup') popupMode = Boolean(e.data.on)
  })

  // ---------- "Abrir PIX" (segunda tela) ----------
  // Só durante a geração automática pela tela: a janela que a Meta abriria vira uma aba que a extensão abre.
  // Nada é guardado aqui: o endereço vai direto para a extensão, que confere o domínio antes de abrir.
  let popupMode = false
  const THIRD = /^https:\/\/www\.facebook\.com\/billing_interfaces\/third_party_initialization\//
  const PAYPAGE = /^https:\/\/([a-z0-9-]+\.)*ebanx\.com\/|^https:\/\/([a-z0-9-]+\.)*dlocal\.com\//
  // A Meta embrulha links externos em l.facebook.com/l.php?u=…: desembrulha antes de conferir o domínio.
  const unwrap = (h) => { try { const u = new URL(String(h), location.href); return /^lm?\.facebook\.com$/.test(u.hostname) && u.pathname === '/l.php' && u.searchParams.get('u') ? new URL(u.searchParams.get('u')).href : u.href } catch { return '' } }
  const realOpen = window.open
  window.open = function (u, ...rest) {
    if (!popupMode) return realOpen.call(this, u, ...rest)
    // Endereço da segunda tela (Meta) ou da própria EBANX/dLocal: vai para a extensão. Qualquer outro abre de verdade.
    const seen = (x) => { try { const href = unwrap(x); if (THIRD.test(href) || PAYPAGE.test(href)) { popupMode = false; window.postMessage({ source: 'uc-pix-hook', third: href }, location.origin) } else if (!/^about:/.test(href)) realOpen.call(window, href) } catch { /* ignora */ } }
    if (u) seen(u)
    const loc = { assign: seen, replace: seen, toString: () => 'about:blank' }
    Object.defineProperty(loc, 'href', { get: () => 'about:blank', set: seen })
    const w = { closed: false, close() { this.closed = true }, focus() {}, blur() {}, postMessage() {}, opener: null, document: { write() {}, close() {}, open() {}, title: '' } }
    Object.defineProperty(w, 'location', { get: () => loc, set: seen })
    return w
  }
  // Desde 14/12/2026 a Meta abre a EBANX por link (<a target=_blank>), sem window.open: durante a geração automática
  // o clique nesse link (do usuário ou do próprio site, a.click()) também vira aviso para a extensão, sem abrir nada.
  const payHref = (a) => { const h = unwrap(a.href); return THIRD.test(h) || PAYPAGE.test(h) ? h : null }
  const grab = (h) => { popupMode = false; window.postMessage({ source: 'uc-pix-hook', third: h }, location.origin) }
  document.addEventListener('click', (e) => {
    if (!popupMode) return
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    const h = a && payHref(a)
    if (h) { e.preventDefault(); e.stopImmediatePropagation(); grab(h) }
  }, true)
  const aClick = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { const h = popupMode && payHref(this); if (h) return grab(h); return aClick.apply(this, arguments) }

  // ---------- filtro do relatório ----------
  const SECRET_KEY = /^(fb_dtsg|fb_dtsg_ag|lsd|jazoest|av|dpr|ph|access_token|token|session|cookie|qpl_active_flow_ids|x_fb_lsd|_reqname|_reqsrc|_sessionid|cquick|cquick_token|ctarget|__(a|aaid|user|req|hs|dyn|csr|rev|s|hsi|comet_req|ccg|spin_[a-z]+|jssesw|hblp|hsdp|crn|bid|activeScenarioIDs|activeScenarios|interactionsMetadata|crash_obid|dr)|__relay_internal__\w*)$|token|hash|secret|password|senha|cuid|session_id|cookie/i
  const KEEP = /^(fb_api_req_friendly_name|fb_api_caller_class|doc_id|method|__typename|__is\w+)$/
  const NOISE = /\/(ajax\/bz|ajax\/bulk-route-definitions|ajax\/webstorage|ajax\/qm|ajax\/haste-response|ajax\/navigation|ajax\/bootloader-endpoint|logging|falco|customer_behavior_logger|security\/hsts|tr\/?$)/
  const numEq = (a, b) => b > 0 && Math.abs(a - b) < 0.005
  function scalar(v) {
    if (typeof v === 'boolean' || v === null) return v
    if (typeof v === 'number') {
      if (rec && numEq(v, rec.amount)) return '{VALOR}'
      if (rec && numEq(v, rec.amount * 100)) return '{VALOR_EM_CENTAVOS}'
      return '{numero}'
    }
    const s = String(v)
    if (s.includes('000201') && /6304/.test(s)) return '{CODIGO_PIX}'
    if (rec && rec.account && s === rec.account) return '{CONTA}'
    if (rec && rec.account && s === `act_${rec.account}`) return 'act_{CONTA}'
    const n = Number(s.replace(',', '.'))
    if (rec && s.trim() && !Number.isNaN(n)) { if (numEq(n, rec.amount)) return '{VALOR}'; if (numEq(n, rec.amount * 100)) return '{VALOR_EM_CENTAVOS}' }
    if (/^[A-Z][A-Z0-9_]{1,60}$/.test(s) || /^[a-z0-9]+(_[a-z0-9]+)+$/.test(s)) return s // nomes de opção (PIX, platformized_ebanx_pix_BR…)
    if (/^https:\/\//.test(s)) { try { const u = new URL(s); return `https://${u.host}/…` } catch { return '{link}' } }
    if (s === '') return ''
    if (/^\d+$/.test(s)) return '{id}'
    return /^[A-Za-zÀ-ú ]{1,20}$/.test(s) ? s : '{texto}' // nomes de pessoas/empresas, códigos e chaves: nunca
  }
  function shape(v, depth = 0, key = '') {
    if (depth > 8) return '…'
    if (Array.isArray(v)) return v.slice(0, 3).map((x) => shape(x, depth + 1, key))
    if (v && typeof v === 'object') {
      const o = {}
      for (const k of Object.keys(v).slice(0, 45)) o[k] = KEEP.test(k) ? String(v[k]).slice(0, 80) : SECRET_KEY.test(k) ? '[oculto]' : shape(v[k], depth + 1, k)
      return o
    }
    return scalar(v)
  }
  function pixPaths(v, path = '', out = []) {
    if (out.length > 5) return out
    if (typeof v === 'string' && v.includes('000201') && v.includes('6304')) out.push(path || '(raiz)')
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) pixPaths(v[k], path ? `${path}.${k}` : k, out)
    return out
  }
  function parseBody(b) {
    if (b == null) return null
    if (typeof FormData !== 'undefined' && b instanceof FormData) b = new URLSearchParams([...b].filter(([, x]) => typeof x === 'string'))
    if (b instanceof URLSearchParams) b = b.toString()
    if (typeof b !== 'string') return '(binário)'
    const t = b.trim()
    if (t.startsWith('{') || t.startsWith('[')) try { return JSON.parse(t) } catch { return '(texto)' }
    const o = {}
    for (const [k, x] of new URLSearchParams(t)) {
      if (/^(variables|params|input|data)$/i.test(k)) try { o[k] = JSON.parse(x); continue } catch { /* texto */ }
      o[k] = x
    }
    return o
  }
  function parseRes(text) {
    if (!text || text.length > 3_000_000) return null
    const first = text.replace(/^for \(;;\);/, '').split('\n')[0].trim()
    if (!first.startsWith('{') && !first.startsWith('[')) return null
    try { return JSON.parse(first) } catch { return null }
  }

  // ---------- aprende o pedido do Pix (molde) ----------
  function walk(v, fn, key = '') {
    if (Array.isArray(v)) return v.map((x) => walk(x, fn, key))
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = walk(v[k], fn, k); return o }
    return fn(v, key)
  }
  function learnTemplate(req, res) {
    const step = res?.data?.billing_add_funds?.paymentStep
    const vars = req?.variables
    if (!step || !vars?.input || !/pix/i.test(JSON.stringify(vars.input.credential_id || vars.input.network_id || ''))) return
    const account = String(vars.input.billable_account_payment_legacy_account_id || step.payer_id || '')
    const raw = vars.input.payment_amount?.amount
    if (!account || raw == null) return
    const fmt = /[.,]\d{2}$/.test(String(raw)) ? 2 : 0
    const tpl = walk(vars, (v, key) => {
      if (key === 'actor_id') return '{ATOR}'
      if (key === 'client_mutation_id') return '{N}'
      if (String(v) === account) return '{CONTA}'
      if (typeof v === 'string' && /^upl_wizard_\d{10,}_/.test(v)) return '{UPL_WIZ}'
      if (typeof v === 'string' && /^upl_\d{10,}_/.test(v)) return '{UPL}'
      return v
    })
    tpl.input.payment_amount.amount = '{VALOR}'
    window.postMessage({ source: 'uc-pix-hook', template: { docId: String(req.doc_id), name: String(req.fb_api_req_friendly_name), vars: tpl, fmt, at: Date.now() } }, location.origin)
  }

  function observe(method, rawUrl, body, status, text) {
    let u
    try { u = new URL(rawUrl, location.href) } catch { return }
    if (!/(^|\.)facebook\.com$/.test(u.hostname) || u.hostname !== location.hostname) return
    const req = method.toUpperCase() === 'POST' && u.pathname === '/api/graphql/' ? parseBody(body) : null
    if (req && typeof req === 'object' && req.fb_dtsg) for (const [k, v] of Object.entries(req)) if (!SESSION_SKIP.test(k) && typeof v === 'string') session[k] = v
    const res = text ? parseRes(text) : null
    // Diagnóstico: durante a geração, avisa só o NOME de cada pedido GraphQL (nada de conteúdo).
    if (popupMode && req && typeof req === 'object' && req.fb_api_req_friendly_name) window.postMessage({ source: 'uc-pix-hook', name: String(req.fb_api_req_friendly_name).slice(0, 60) }, location.origin)
    if (req && PIX_MUTATION.test(String(req.fb_api_req_friendly_name || ''))) {
      learnTemplate(req, res)
      const st = res?.data?.billing_add_funds?.paymentStep
      // Contas EBANX/dLocal: a resposta do "Avançar" traz o endereço da tela do Pix (sem código): avisa a extensão.
      if (popupMode && st && typeof st.copy_code !== 'string') {
        let link = null
        walk(st, (v) => { if (!link && typeof v === 'string' && /^https:\/\//.test(v)) { const h = unwrap(v); if (THIRD.test(h) || PAYPAGE.test(h)) link = h } return v })
        if (link) grab(link)
      }
      if (st && typeof st.copy_code === 'string') window.postMessage({ source: 'uc-pix-hook', seen: {
        code: st.copy_code, payer: st.payer_id != null ? String(st.payer_id) : null,
        cents: st.amount?.amount_with_offset != null ? Number(st.amount.amount_with_offset) : null,
        expires: Number(st.expiration_time) > 0 ? new Date(Number(st.expiration_time) * 1000).toISOString() : null,
      } }, location.origin)
    }
    // v0.18.0: durante a geração pela tela, o código pode vir numa resposta com outro nome (a Meta muda os nomes):
    // procura um código Pix (000201…6304XXXX) em qualquer resposta GraphQL deste momento. Um só código, senão ignora.
    // Nunca de respostas da lista de pendentes (traz links/códigos de Pix antigos).
    else if (popupMode && res && text && FRESH.test(String(req?.fb_api_req_friendly_name || '')) && text.includes('000201')) {
      const codes = new Set()
      walk(res, (v) => { if (typeof v === 'string') (v.replace(/[\r\n\t]/g, '').match(/00020\d[\s\S]{40,560}?6304[0-9A-Fa-f]{4}/g) || []).forEach((c) => codes.add(c)); return v })
      if (codes.size === 1) window.postMessage({ source: 'uc-pix-hook', seen: { code: [...codes][0], payer: null, cents: null, expires: null } }, location.origin)
      // Endereço da segunda tela na mesma resposta (sem código): avisa a extensão.
    } else if (popupMode && res && text && FRESH.test(String(req?.fb_api_req_friendly_name || '')) && /ebanx\.com|dlocal\.com|third_party_initialization/.test(text)) {
      let link = null
      walk(res, (v) => { if (!link && typeof v === 'string' && /^https:\/\//.test(v)) { const h = unwrap(v); if (THIRD.test(h) || PAYPAGE.test(h)) link = h } return v })
      if (link) grab(link)
    }
    if (!rec || NOISE.test(u.pathname)) return
    const q = {}
    for (const [k, v] of u.searchParams) q[k] = KEEP.test(k) ? v.slice(0, 80) : SECRET_KEY.test(k) ? '[oculto]' : scalar(v)
    const reqAny = req || parseBody(body)
    window.postMessage({ source: 'uc-pix-hook', entry: {
      at: Date.now(), method: method.toUpperCase(), path: u.host + u.pathname.replace(/\d{5,}/g, '{id}'), query: q, status,
      name: (reqAny && typeof reqAny === 'object' && (reqAny.fb_api_req_friendly_name || '')) || '',
      request: reqAny && typeof reqAny === 'object' ? shape(reqAny) : reqAny, response: res ? shape(res) : null,
      pixIn: res ? pixPaths(res) : (text && text.includes('000201') ? ['(texto da resposta)'] : []),
    } }, location.origin)
  }
  const ofetch = window.fetch
  window.fetch = async function (input, init) {
    const res = await ofetch.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : input?.url
      const method = init?.method || input?.method || 'GET'
      const gql = /\/api\/graphql\//.test(String(url))
      if (rec || gql) {
        const b = init?.body
        const name = !gql ? '' : b instanceof URLSearchParams || (typeof FormData !== 'undefined' && b instanceof FormData) ? String(b.get('fb_api_req_friendly_name') || '') : String(b ?? '').match(/fb_api_req_friendly_name=([^&]+)/)?.[1] || ''
        if (rec || popupMode || PIX_MUTATION.test(name)) res.clone().text().then((t) => observe(method, url, init?.body, res.status, t)).catch(() => undefined)
        else observe(method, url, init?.body, res.status, null)
      }
    } catch { /* nunca atrapalha o site */ }
    return res
  }
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (m, u) { this.__uc = { m, u }; return open.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function (b) {
    if (this.__uc) this.addEventListener('loadend', () => { try { observe(this.__uc.m, this.__uc.u, b, this.status, this.responseType === '' || this.responseType === 'text' ? this.responseText : '') } catch { /* ignora */ } })
    return send.apply(this, arguments)
  }

  // ---------- gerar (só quando você clica) ----------
  let n = 1
  async function generate({ account, amount, template }) {
    if (!session.fb_dtsg || !session.__user) return { ok: false, error: 'A página ainda não carregou a sessão. Espere uns segundos ou abra Cobrança e pagamentos.' }
    if (!/^\d{5,25}$/.test(String(account)) || !(amount >= 1)) return { ok: false, error: 'Pedido inválido.' }
    if (!session.fb_dtsg || !session.__user) return { ok: false, error: 'A página ainda não carregou a sessão. Espere uns segundos ou abra Cobrança e pagamentos.' }
    if (!template?.docId || !template?.vars?.input) return { ok: false, error: 'Ainda não aprendi o pedido do Pix. Gere um Pix pela tela uma vez.' }
    const credential = JSON.stringify([template.vars.input.credential_id, template.vars.input.network_id])
    if (!/pix/i.test(credential) || /card|cart|boleto|credit/i.test(credential)) return { ok: false, error: 'O molde aprendido não é de PIX. Ensine de novo.' }
    const upl = `upl_${Date.now()}_${crypto.randomUUID()}`
    const wiz = `upl_wizard_${Date.now()}_${crypto.randomUUID()}`
    const value = template.fmt === 0 && Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
    const vars = walk(template.vars, (v) => (v === '{CONTA}' ? String(account) : v === '{VALOR}' ? value : v === '{ATOR}' ? session.__user : v === '{N}' ? String(n++) : v === '{UPL}' ? upl : v === '{UPL_WIZ}' ? wiz : v))
    const body = new URLSearchParams({ ...session, fb_api_caller_class: 'RelayModern', fb_api_req_friendly_name: template.name, variables: JSON.stringify(vars), server_timestamps: 'true', doc_id: template.docId })
    let text
    try {
      const r = await ofetch('/api/graphql/', { method: 'POST', body, credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
      text = await r.text()
    } catch { return { ok: false, error: 'Sem resposta da Meta.' } }
    const res = parseRes(text)
    const step = res?.data?.billing_add_funds?.paymentStep
    if (!step) {
      const msg = String(res?.errors?.[0]?.summary || res?.errors?.[0]?.message || res?.error?.message || 'A Meta recusou o pedido.').slice(0, 160)
      return { ok: false, refused: true, error: msg }
    }
    const links = []
    walk(step, (v) => { const h = typeof v === 'string' && /^https:\/\//.test(v) ? unwrap(v) : ''; if (/^https:\/\/[\w.-]*ebanx\.com\//.test(h)) links.push(h) })
    return {
      ok: true,
      code: typeof step.copy_code === 'string' ? step.copy_code : null,
      cents: step.amount?.amount_with_offset != null ? Number(step.amount.amount_with_offset) : null,
      payer: step.payer_id != null ? String(step.payer_id) : null,
      expires: Number(step.expiration_time) > 0 ? new Date(Number(step.expiration_time) * 1000).toISOString() : null,
      link: links[0] || null,
    }
  }
})()
