// Gera o Pix PELA TELA da Meta, numa aba que a própria extensão abriu para UM pedido (conta + valor).
// Usado quando o pedido direto é recusado (contas com a segunda tela "Abrir PIX", ex.: dLocal).
// Só clica em: "Adicionar saldo", "Outra", "PIX", "Avançar" e "Abrir PIX". Nunca escolhe cartão, boleto ou outro meio,
// nunca paga. Confere conta (endereço), meio (PIX marcado) e valor total antes de avançar. Na dúvida, para.
;(async () => {
  if (window.top !== window || window.__ucPixScreen) return
  window.__ucPixScreen = true
  let job = null
  for (let i = 0; i < 10 && !job; i++) {
    job = await chrome.runtime.sendMessage({ type: 'screenJobForMe' }).catch(() => null)
    if (!job) await new Promise((ok) => setTimeout(ok, 500))
  }
  if (!job) return
  window.__ucScreenJob = true // o gen.js não guarda de novo o mesmo Pix
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
  // "R$ 1.500,00", "R$ 150.00" (EBANX) e "1,500.00": o separador seguido de 2 dígitos no fim é o dos centavos.
  const money = (s) => { const t = String(s).replace(/[^\d.,]/g, ''); const m = /[.,](\d{2})$/.exec(t); return Number((m ? t.slice(0, -3) : t).replace(/[.,]/g, '') + (m ? `.${m[1]}` : '')) }
  const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const FORBIDDEN = /cart[aã]o|cr[eé]dito|d[eé]bito|boleto|nubank|mercado pago|paypal|pagar agora|remover|excluir/i
  const shown = (e) => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
  const ownText = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim()
  const dialog = () => [...document.querySelectorAll('[role=dialog],dialog')].filter(shown).pop() || null
  const byText = (scope, re) => {
    const all = [...(scope || document).querySelectorAll('[role=button],button,a,[role=radio],label,span,div')].filter((e) => shown(e) && re.test(ownText(e)))
    return all.filter((e) => !all.some((o) => o !== e && e.contains(o))) // o mais interno
  }
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await wait(400) } return null }
  const done = async (line) => { await chrome.runtime.sendMessage({ type: 'screenDone', line: `${job.client_name}: ${line}` }).catch(() => undefined); return line }
  const accountOfUrl = () => { const q = new URL(location.href).searchParams; for (const k of ['asset_id', 'act', 'payment_account_id']) { const v = (q.get(k) || '').replace('act_', ''); if (/^\d{5,25}$/.test(v)) return v } return null }

  if (accountOfUrl() !== String(job.account_id)) return done('a página aberta não é da conta pedida. Nada foi gerado.')
  // Link da tela do Pix (EBANX/dLocal ou a página de terceiros da Meta). A dLocal usa facebook.dlocal.com e, no Pix
  // pendente, pay.dlocal.com (visto em 16/12/2026): vale qualquer *.dlocal.com. Desde 14/12/2026 a Meta abre a EBANX por um
  // link comum (<a target=_blank>), não por window.open: a extensão lê o endereço do link, sem clicar nele.
  const PAY = /^https:\/\/(([a-z0-9-]+\.)*ebanx\.com|([a-z0-9-]+\.)*dlocal\.com)\/|^https:\/\/www\.facebook\.com\/billing_interfaces\/third_party_initialization\//
  // A Meta embrulha os links externos em l.facebook.com/l.php?u=…: desembrulha antes de conferir o domínio.
  const unwrap = (h) => { try { const u = new URL(h, location.href); return /^lm?\.facebook\.com$/.test(u.hostname) && u.pathname === '/l.php' && u.searchParams.get('u') ? u.searchParams.get('u') : u.href } catch { return '' } }
  const payLinks = () => [...document.querySelectorAll('a[href]')].filter(shown).map((a) => unwrap(a.href)).filter((h) => PAY.test(h))
  // Pix pendente nos DADOS da página (cartão "Fundos pré-pagos pendentes": instrument_type PIX + valor + download_link).
  // Lido sem clicar em nada. A tela da EBANX/dLocal confere o valor de novo antes de guardar.
  // Pendentes cujo código já foi usado num abastecimento anterior (o cliente não pagou aquele): não servem.
  const usedSet = new Set(job.used || [])
  const isUsed = (h) => { try { const x = new URL(h); return usedSet.has(x.hostname + x.pathname) } catch { return false } }
  const pendingFromData = () => {
    const str = (x) => { try { return JSON.parse(`"${x}"`) } catch { return '' } }
    for (const sc of document.scripts) {
      const t = sc.textContent || ''
      if (!t.includes('PendingPaymentsCard') || !t.includes('download_link')) continue
      const card = t.slice(t.indexOf('PendingPaymentsCard'))
      const re = /"instrument_type":"PIX"[\s\S]{0,4000}?"formatted_amount":"([^"]{1,40})"[\s\S]{0,600}?"download_link":"([^"]{10,600})"/g
      for (let m = re.exec(card); m; m = re.exec(card)) {
        const link = unwrap(str(m[2]))
        if (PAY.test(link) && !isUsed(link) && Math.abs(money(str(m[1])) - job.amount) < 0.005) return link
      }
    }
    return null
  }
  const openPay = async (url, line, reuse = false) => {
    const r = await chrome.runtime.sendMessage({ type: 'openThird', url, reuse, id: job.id, account_id: String(job.account_id), amount: job.amount, client_name: job.client_name }).catch(() => null)
    return done(r?.ok ? line : (r?.message || 'não consegui abrir a tela do Pix.'))
  }
  // Pix JÁ criado nesta conta com o mesmo valor ("Fundos pré-pagos pendentes" → "PIX: R$ 150,00" → "Mais opções" → "Exibir"):
  // lê esse em vez de criar outro. Só abre o menu "Mais opções" da linha (não clica em mais nada).
  const press = (e) => {
    const b = e.closest('[role=button],button') || e
    const r = b.getBoundingClientRect()
    const o = { bubbles: true, cancelable: true, composed: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }
    for (const [C, t] of [[PointerEvent, 'pointerover'], [PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) b.dispatchEvent(new C(t, o))
  }
  const pendingLink = async () => {
    const rows = () => byText(document, /^PIX:\s*R\$\s?[\d.,]+$/i).filter((e) => Math.abs(money(ownText(e)) - job.amount) < 0.005)
    const moreOf = (label) => {
      let row = label
      for (let i = 0; i < 12 && row && !byText(row, /^Mais opções$/i).length; i++) row = row.parentElement
      const more = row ? byText(row, /^Mais opções$/i) : []
      // "Data de vencimento indisponível" = Pix morto (a tela da dLocal não mostra código): não serve.
      if (row && /vencimento indispon|expirou|expirado/i.test(row.innerText)) return null
      return more.length === 1 && byText(row, /^PIX:\s*R\$/i).length === 1 ? more[0] : null
    }
    const menuOpen = () => [...document.querySelectorAll('[role=menu]')].some(shown)
    for (let n = 0; n < rows().length; n++) {
      const before = new Set(payLinks())
      let href = null
      // A página pode ainda não responder ao clique logo que carrega: tenta abrir o menu até 4 vezes.
      for (let k = 0; k < 4 && !href; k++) {
        const more = rows()[n] && moreOf(rows()[n])
        if (!more) break
        if (!menuOpen()) press(more) // o menu da Meta só abre com o "apertar" completo do mouse (um click() sozinho não abre)
        href = await until(() => payLinks().find((h) => !before.has(h)) || payLinks().find((h) => !isUsed(h)) || payLinks()[0], 4000)
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }))
      if (href && !isUsed(href)) return href
      if (href) await wait(800) // este já foi usado: fecha o menu e tenta a próxima linha do mesmo valor
    }
    return null
  }

  // 1) Adicionar saldo
  // Sem permissão de pagamento a Meta não mostra "Adicionar saldo": avisa na hora, sem esperar.
  const NO_PERM = /Permissões necessárias|peça ajuda a um admin da conta/i
  const add = await until(() => byText(document, /^Adicionar saldo$/i)[0] || (NO_PERM.test(document.body.innerText) ? 'perm' : null), 40_000)
  if (add === 'perm') return done('seu Facebook não tem permissão de PAGAMENTO nesta conta (a Meta mostra "Permissões necessárias"). Peça ao admin da conta para liberar "Gerenciar pagamentos"/controle total para você. Nada foi gerado.')
  if (!add) return done('não achei "Adicionar saldo" (login do Facebook?). Nada foi gerado.')
  // A lista de pendentes ("PIX: R$ 100,00") chega DEPOIS do resto da página — às vezes 10 s depois. ("Atividade de
  // pagamento" também está no menu lateral, então não serve de sinal.) Espera o Pix do mesmo valor aparecer nos dados ou na tela.
  const labelSeen = () => byText(document, /^PIX:\s*R\$\s?[\d.,]+$/i).some((e) => Math.abs(money(ownText(e)) - job.amount) < 0.005)
  await until(() => pendingFromData() || labelSeen() || /Fundos pré-pagos pendentes/i.test(document.body.innerText), job.advanced ? 25_000 : 12_000)
  await wait(1000)
  const old = pendingFromData() || await pendingLink()
  if (old) return openPay(old, `a Meta já tinha um Pix pendente de ${brl(job.amount)} nesta conta: lendo o código dele (nenhum Pix novo criado)…`, !job.advanced && !job.lookOnly)
  // Página recarregada depois de um "Avançar" sem resposta: NUNCA gera outro. A Meta pode levar alguns minutos para pôr
  // o Pix criado em "Fundos pré-pagos pendentes": recarrega e procura de novo até 4 vezes (≈ 3 min) antes de desistir.
  if (job.advanced || job.lookOnly) {
    const k = `uc-pix-reload-${job.id}`
    const n = Number(sessionStorage.getItem(k) || 0)
    if (n < (job.advanced ? 4 : 1)) {
      sessionStorage.setItem(k, String(n + 1))
      if (job.advanced) await chrome.runtime.sendMessage({ type: 'screenStep', step: 'avancou' }).catch(() => undefined) // ainda esperando a Meta
      await wait(20_000)
      location.reload()
      return
    }
    return done(job.advanced
      ? 'a Meta ainda não mostrou o Pix criado depois do "Avançar". Pode ter gerado um Pix: tento ler de novo em 15 min, sem criar outro.'
      : 'o Pix da tentativa anterior ainda não aparece nos pendentes da Meta. Pode ter gerado um Pix: procuro de novo em 15 min (só crio outro depois de 3 h).')
  }
  add.click()
  const dlg = await until(() => { const d = dialog(); return d && /Adicionar fundos/i.test(d.innerText) && d.querySelector('input') ? d : null }, 30_000)
  if (!dlg) return done('a janela "Adicionar fundos" não abriu. Nada foi gerado.')

  // 2) Valor
  const other = byText(dlg, /^Outra$/i)[0]
  if (other) { other.click(); await wait(600) }
  const field = () => [...dlg.querySelectorAll('input')].find((i) => shown(i) && /valor/i.test(`${i.getAttribute('aria-label') || ''} ${i.labels?.[0]?.innerText || ''}`))
  const inp = await until(field, 8000)
  if (!inp) return done('não achei o campo do valor. Nada foi gerado.')
  const v = job.amount.toFixed(2).replace('.', ',')
  inp.focus()
  inp.select()
  if (!document.execCommand('insertText', false, v)) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, v)
    inp.dispatchEvent(new Event('input', { bubbles: true }))
  }
  inp.dispatchEvent(new Event('change', { bubbles: true }))
  inp.blur()
  await wait(1500)

  // 3) PIX (e só PIX)
  const radios = () => [...dlg.querySelectorAll('input[type=radio],[role=radio]')].filter(shown)
  const isOn = (r) => r.checked === true || r.getAttribute('aria-checked') === 'true'
  const rowOf = (r) => { let e = r; for (let i = 0; i < 8 && e.parentElement && e.parentElement !== dlg; i++) { e = e.parentElement; if (e.querySelectorAll('input[type=radio],[role=radio]').length > 1) return null; if (/\S/.test(ownText(e)) && ownText(e).length > 2) return e } return e }
  const pixRadio = () => radios().find((r) => { const row = rowOf(r); return row && /^PIX\b/i.test(ownText(row)) && !FORBIDDEN.test(ownText(row)) })
  const pr = await until(pixRadio, 8000)
  if (!pr) return done('não achei a opção PIX. Nada foi gerado.')
  if (!isOn(pr)) { pr.click(); await wait(800) }
  if (!isOn(pr)) { (byText(rowOf(pr), /^PIX$/i)[0] || rowOf(pr)).click(); await wait(800) }
  const on = radios().filter(isOn)
  if (on.length !== 1 || on[0] !== pr) return done('não consegui deixar SÓ o PIX marcado. Nada foi gerado.')

  // 4) Confere o valor total antes de avançar
  // Algumas contas não mostram a linha "Valor total" (sem taxa): aí vale o valor que ficou no campo.
  const total = await until(() => {
    const box = dlg.isConnected ? dlg : dialog() || dlg
    const m = /Valor total\s*R\$\s?([\d.]+,\d{2})/i.exec(box.innerText.replace(/\s+/g, ' '))
    if (m) return money(m[1])
    const f = field()
    return f && f.isConnected && /\d/.test(f.value) && !/Valor total/i.test(box.innerText) ? money(f.value) : null
  }, 8000)
  if (total == null) {
    const t = dlg.isConnected ? dlg.innerText.replace(/\s+/g, ' ') : '(janela trocada)'
    const i = t.search(/Valor total/i)
    return done(`não consegui ler o valor total (aba ${document.visibilityState}; tela: "${i < 0 ? t.slice(-60) : t.slice(i, i + 40)}"). Nada foi gerado.`)
  }
  if (Math.abs(total - job.amount) > 0.004) return done(`o valor total na tela (${brl(total)}) não é o pedido (${brl(job.amount)}). Nada foi gerado.`)
  if (accountOfUrl() !== String(job.account_id)) return done('a conta mudou no meio. Nada foi gerado.')

  // 5) Avançar → código direto (a extensão pega da resposta) ou segunda tela ("Abrir PIX")
  const next = byText(dlg, /^Avançar$/i)
  if (next.length !== 1) return done('não achei um único "Avançar". Nada foi gerado.')
  let third = null, seen = false
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.source !== 'uc-pix-hook') return
    if (e.data.third) third = e.data.third
    if (e.data.seen) seen = e.data.seen
  })
  // Depois do "Avançar" a Meta pode criar o Pix: o background espera mais e não repete logo.
  await chrome.runtime.sendMessage({ type: 'screenStep', step: 'avancou' }).catch(() => undefined)
  // A Meta pode abrir a janela do Pix sozinha logo depois do "Avançar" (visto em 04/12/2026) ou pedir "Abrir PIX".
  window.postMessage({ source: 'uc-pix-popup', on: true }, location.origin)
  await wait(300) // o aviso chega à página de forma assíncrona: só clica depois
  const linksBefore = new Set(payLinks())
  next[0].click()
  const open = await until(() => seen || third || payLinks().find((h) => !linksBefore.has(h)) || byText(document, /^(Abrir PIX|Voltar para PIX)$/i)[0], 50_000)
  if (typeof open === 'string' && !third) third = open // link novo para a EBANX/dLocal na tela: usa o endereço, sem clicar
  if (!open) {
    // Nada apareceu: recarrega a página. O Pix criado aparece em "Fundos pré-pagos pendentes" e é lido de lá (sem gerar outro).
    window.postMessage({ source: 'uc-pix-popup', on: false }, location.origin)
    location.reload()
    return
  }
  if (seen) {
    window.postMessage({ source: 'uc-pix-popup', on: false }, location.origin)
    // Guarda AQUI, para a conta e o valor deste pedido, antes de a janela fechar.
    if (!seen.code || !/^000201/.test(seen.code)) return done('a Meta gerou o Pix mas não devolveu o código. Pode ter gerado um Pix: confira em Pagamentos no Gerenciador.')
    if (seen.payer && seen.payer !== String(job.account_id)) return done('a Meta devolveu outra conta. Nada foi guardado.')
    if (seen.cents != null && seen.cents !== Math.round(job.amount * 100)) return done('a Meta devolveu outro valor. Nada foi guardado.')
    const r = await chrome.runtime.sendMessage({ type: 'capture', body: { account_id: String(job.account_id), amount: job.amount, code: seen.code, expires_at: seen.expires } }).catch(() => null)
    return done(r?.ok ? `Pix de ${brl(job.amount)} guardado ✓` : `Pix gerado, mas o Undercut não guardou: ${r?.message || 'sem resposta'}. Pode ter gerado um Pix.`)
  }
  if (!third) { window.postMessage({ source: 'uc-pix-popup', on: true }, location.origin); await wait(300); open.click() }
  const url = await until(() => third, 30_000)
  window.postMessage({ source: 'uc-pix-popup', on: false }, location.origin)
  if (!url) return done('"Abrir PIX" não abriu a tela do Pix. Confira a conta no Gerenciador.')
  const r = await chrome.runtime.sendMessage({ type: 'openThird', url, id: job.id, account_id: String(job.account_id), amount: job.amount, client_name: job.client_name })
  return done(r?.ok ? 'abrindo a segunda tela do Pix para ler o código…' : (r?.message || 'não consegui abrir a segunda tela.'))
})()
