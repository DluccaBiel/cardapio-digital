// Geração automática do Pix na página da Meta — SEM botão nem painel (v0.11.0).
// O background manda a fila; aqui repetimos o pedido da própria Meta que cria o Pix (só PIX), conferimos conta,
// valor e código e guardamos no Undercut. Se a conta não aceita o pedido direto (ou a Meta não devolve código
// nem tela), devolvemos o pedido para o background seguir a TELA (screen.js) — nada fica parado esperando você.
;(() => {
  if (window.__ucPixGen || window.top !== window) return
  window.__ucPixGen = true

  // Molde visto em 04/12/2026. Ao gerar um Pix pela tela, a extensão reaprende sozinha (hook.js → pixTemplate).
  const DEFAULT_TEMPLATE = { docId: '28901527459549962', name: 'BillingThirdPartyAddFundsStateInitMutation', fmt: 2, vars: { input: {
    actor_id: '{ATOR}', billable_account_payment_legacy_account_id: '{CONTA}', client_mutation_id: '{N}', credential_id: 'platformized_ebanx_pix_BR',
    draft_auto_reload_info: null, intent: 'SB_FUNDING', lpm_additional_data: {}, network_id: 'platformized_ebanx_pix_BR', payment_amount: { amount: '{VALOR}', currency: 'BRL' },
    payment_credential_provider: 'ebanx_direct', payment_credential_type: 'ALTPAY', platform_trust_token: null, save_lpm_for_recurring: false,
    upl_logging_data: { billing_notification_id: '', context: 'billingthirdparty', credential_id: 'platformized_ebanx_pix_BR', credential_type: 'ALT_PAY', entry_point: 'BILLING_HUB',
      external_flow_id: '{UPL}', target_name: 'BillingThirdPartyAddFundsStateInitMutation', user_session_id: '{UPL}', wizard_config_name: 'THIRD_PARTY_ADD_FUNDS_SUB_CONFIG',
      wizard_name: 'ADD_FUNDS_EP', wizard_screen_name: 'add_funds_landing_state_display', wizard_session_id: '{UPL_WIZ}' } } } }
  const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const crcOk = (c) => { const m = /6304([0-9A-F]{4})$/i.exec(c); if (!m) return false; let x = 0xffff; for (const ch of c.slice(0, -4)) { x ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) x = x & 0x8000 ? ((x << 1) ^ 0x1021) & 0xffff : (x << 1) & 0xffff } return x.toString(16).toUpperCase().padStart(4, '0') === m[1].toUpperCase() }
  let running = false

  function ask(item) {
    const id = Math.random().toString(36).slice(2)
    return new Promise(async (ok) => {
      const { pixTemplate } = await chrome.storage.local.get('pixTemplate')
      const done = (e) => { if (e.source === window && e.data?.source === 'uc-pix-result' && e.data.id === id) { window.removeEventListener('message', done); ok(e.data) } }
      window.addEventListener('message', done)
      setTimeout(() => { window.removeEventListener('message', done); ok({ ok: false, error: 'A Meta demorou demais para responder. Pode ter gerado um Pix: confira em Pagamentos antes de gerar de novo.' }) }, 30_000)
      window.postMessage({ source: 'uc-pix-run', id, account: item.account_id, amount: item.amount, template: pixTemplate || DEFAULT_TEMPLATE }, location.origin)
    })
  }

  /** Um pedido: { line } quando terminou aqui, { screen: true } quando a conta precisa da tela. */
  async function generateOne(item) {
    const r = await ask(item)
    if (!r.ok) return r.refused ? { screen: true, why: r.error } : { line: `${item.client_name}: ${r.error}` }
    if (r.payer && r.payer !== String(item.account_id)) return { line: `${item.client_name}: a Meta devolveu outra conta. Nada foi guardado.` }
    if (r.cents != null && Math.round(item.amount * 100) !== r.cents) return { line: `${item.client_name}: a Meta devolveu outro valor. Nada foi guardado.` }
    if (r.code) {
      if (!r.code.startsWith('000201') || !crcOk(r.code)) return { line: `${item.client_name}: código Pix inválido. Nada foi guardado.` }
      const res = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: String(item.account_id), amount: item.amount, code: r.code, expires_at: r.expires } })
      return { line: res.ok ? `${item.client_name}: Pix de ${brl(item.amount)} guardado ✓` : `${item.client_name}: ${res.message}` }
    }
    if (r.link) {
      const res = await chrome.runtime.sendMessage({ type: 'openPix', url: r.link, id: item.id, account_id: String(item.account_id), amount: item.amount, client_name: item.client_name })
      return { line: res.ok ? `${item.client_name}: a Meta abriu a tela da EBANX. Lendo o código…` : `${item.client_name}: ${res.message}` }
    }
    // Sem código e sem tela da EBANX (visto em Alva/Pingo, 09/12/2026): essa conta usa a segunda tela (dLocal).
    return { screen: true, why: 'a Meta não devolveu código nem tela do Pix' }
  }

  // O background manda a fila (coleta automática). Só responde quando a sessão da página já carregou.
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type !== 'autoGenerate') return
    ;(async () => {
      if (running) return { retry: true }
      const probe = await ask({ account_id: '0', amount: 0, client_name: '' }).catch(() => null)
      if (probe && /sessão/.test(probe.error || '')) return { retry: true }
      running = true
      const lines = [], screen = []
      try {
        for (const it of msg.items) {
          const r = await generateOne(it)
          if (r.screen) screen.push({ ...it, why: r.why })
          else lines.push(r.line)
          await new Promise((ok) => setTimeout(ok, 1200)) // não martela a Meta
        }
      } finally { running = false }
      return { lines, screen }
    })().then(reply)
    return true
  })

  // Pix gerado pela tela (por você ou pelo screen.js): pega o código da resposta da Meta e guarda se houver pedido igual.
  async function onSeen(s) {
    if (window.__ucScreenJob) return // a geração pela tela (screen.js) já guarda com a conta e o valor do pedido
    if (!s.code || !s.code.startsWith('000201') || !crcOk(s.code) || !s.payer || s.cents == null) return
    const r = await chrome.runtime.sendMessage({ type: 'queue' })
    const item = r?.ok ? r.items.find((i) => String(i.account_id) === s.payer && Math.round(i.amount * 100) === s.cents) : null
    if (!item) return
    await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: s.payer, amount: s.cents / 100, code: s.code, expires_at: s.expires } })
  }
  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.data?.source !== 'uc-pix-hook') return
    if (e.data.seen) return onSeen(e.data.seen)
    if (e.data.template) {
      const t = e.data.template
      const cred = JSON.stringify([t.vars?.input?.credential_id, t.vars?.input?.network_id])
      if (/^\d{5,25}$/.test(t.docId) && /pix/i.test(cred) && !/card|cart|boleto|credit/i.test(cred)) await chrome.storage.local.set({ pixTemplate: t })
    }
  })
})()
