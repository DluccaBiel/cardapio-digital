// Roda DENTRO da página da Meta (MAIN world). Só grava quando você liga "Aprender" no botão flutuante.
// Observa os pedidos que o PRÓPRIO site faz e guarda só o FORMATO: nomes dos campos e tipos.
// Nunca guarda tokens, cookies, cabeçalhos, números de conta, valores ou o código Pix (viram {CONTA}, {VALOR}, {CODIGO_PIX}).
;(() => {
  if (window.__ucPixHook) return
  window.__ucPixHook = true
  let rec = null // { account, amount }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'uc-pix-ctl') return
    rec = e.data.on ? { account: String(e.data.account || ''), amount: Number(e.data.amount) || 0 } : null
  })
  const SECRET = /^(fb_dtsg|fb_dtsg_ag|lsd|jazoest|__[a-z_]+|av|dpr|access_token|token|session|cookie|qpl_active_flow_ids|ph|x_fb_lsd|_reqname|_reqsrc|_sessionid|cquick|cquick_token|ctarget|hsi|spin_[a-z]+)$/i
  const KEEP = /^(fb_api_req_friendly_name|fb_api_caller_class|doc_id|method)$/
  const NOISE = /\/(ajax\/bz|ajax\/bulk-route-definitions|ajax\/webstorage|ajax\/qm|ajax\/haste-response|ajax\/navigation|logging|falco|security\/hsts|tr\/?$)/
  const numEq = (a, b) => b > 0 && Math.abs(a - b) < 0.005
  function scalar(v) {
    if (typeof v === 'boolean' || v === null) return v
    if (typeof v === 'number') {
      if (rec && numEq(v, rec.amount)) return '{VALOR}'
      if (rec && numEq(v, rec.amount * 100)) return '{VALOR_EM_CENTAVOS}'
      if (rec && String(v) === rec.account) return '{CONTA}'
      return '{numero}'
    }
    const s = String(v)
    if (s.includes('000201') && /6304/.test(s)) return '{CODIGO_PIX}'
    if (rec && rec.account && s.includes(rec.account)) return s.split(rec.account).join('{CONTA}').replace(/\d/g, '#').slice(0, 60)
    const n = Number(s.replace(',', '.'))
    if (rec && s.trim() && !Number.isNaN(n)) { if (numEq(n, rec.amount)) return '{VALOR}'; if (numEq(n, rec.amount * 100)) return '{VALOR_EM_CENTAVOS}' }
    if (/^[A-Z_]{2,40}$/.test(s)) return s // nomes de opção (ex.: PIX, BOLETO) ajudam a entender
    return s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '{email}').replace(/\d/g, '#').slice(0, 40)
  }
  function shape(v, depth = 0) {
    if (depth > 7) return '…'
    if (Array.isArray(v)) return v.slice(0, 3).map((x) => shape(x, depth + 1))
    if (v && typeof v === 'object') {
      const o = {}
      for (const k of Object.keys(v).slice(0, 40)) o[k] = SECRET.test(k) ? '[oculto]' : KEEP.test(k) ? String(v[k]).slice(0, 80) : shape(v[k], depth + 1)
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
  function report(method, rawUrl, body, status, text) {
    if (!rec) return
    let u
    try { u = new URL(rawUrl, location.href) } catch { return }
    if (!/(^|\.)facebook\.com$/.test(u.hostname) || NOISE.test(u.pathname)) return
    const req = parseBody(body)
    const res = parseRes(text)
    const q = {}
    for (const [k, v] of u.searchParams) q[k] = SECRET.test(k) ? '[oculto]' : KEEP.test(k) ? v.slice(0, 80) : scalar(v)
    const entry = {
      at: Date.now(), method: method.toUpperCase(), path: u.host + u.pathname.replace(/\d{5,}/g, (d) => (rec && d === rec.account ? '{CONTA}' : '{id}')),
      query: q, status, name: (req && typeof req === 'object' && (req.fb_api_req_friendly_name || '')) || '',
      request: req && typeof req === 'object' ? shape(req) : req, response: res ? shape(res) : null,
      pixIn: res ? pixPaths(res) : (text && text.includes('000201') ? ['(texto da resposta)'] : []),
    }
    window.postMessage({ source: 'uc-pix-hook', entry }, location.origin)
  }
  const ofetch = window.fetch
  window.fetch = async function (input, init) {
    const res = await ofetch.apply(this, arguments)
    try {
      if (rec) {
        const url = typeof input === 'string' ? input : input?.url
        const method = init?.method || input?.method || 'GET'
        res.clone().text().then((t) => report(method, url, init?.body, res.status, t)).catch(() => undefined)
      }
    } catch { /* nunca atrapalha o site */ }
    return res
  }
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (m, u) { this.__uc = { m, u }; return open.apply(this, arguments) }
  XMLHttpRequest.prototype.send = function (b) {
    if (rec && this.__uc) this.addEventListener('loadend', () => { try { report(this.__uc.m, this.__uc.u, b, this.status, this.responseType === '' || this.responseType === 'text' ? this.responseText : '') } catch { /* ignora */ } })
    return send.apply(this, arguments)
  }
})()
