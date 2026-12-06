// Roda DENTRO da página (MAIN world), só durante a coleta automática e só em abas que JÁ nascem escondidas
// (janela minimizada da extensão). Em aba escondida o Chrome não desenha a tela, e a Meta deixa de mostrar
// partes da janela "Adicionar fundos" (ex.: "Valor total"). Aqui a página passa a se ver como visível:
// visibilidade, foco, quadros de animação e "está na tela?" (IntersectionObserver). Não lê nem envia nada.
;(() => {
  if (window.__ucAwake || !document.hidden) return
  window.__ucAwake = true
  const fix = (o, k, v) => { try { Object.defineProperty(o, k, { configurable: true, get: () => v }) } catch { /* ignora */ } }
  fix(Document.prototype, 'hidden', false)
  fix(Document.prototype, 'visibilityState', 'visible')
  fix(Document.prototype, 'webkitHidden', false)
  fix(Document.prototype, 'webkitVisibilityState', 'visible')
  Document.prototype.hasFocus = function () { return true }
  for (const ev of ['visibilitychange', 'webkitvisibilitychange']) document.addEventListener(ev, (e) => e.stopImmediatePropagation(), true)
  window.addEventListener('blur', (e) => e.stopImmediatePropagation(), true)
  // Sem pintura não há quadro de animação: troca por um timer.
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16)
  window.cancelAnimationFrame = (id) => clearTimeout(id)
  // Sem pintura o IntersectionObserver não responde: avisa "na tela" logo depois de observar.
  const IO = window.IntersectionObserver
  if (IO) {
    window.IntersectionObserver = class extends IO {
      constructor(cb, opt) { super(cb, opt); this.__ucCb = cb }
      observe(el) {
        super.observe(el)
        setTimeout(() => {
          try {
            const r = el.getBoundingClientRect()
            this.__ucCb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: null, time: performance.now() }], this)
          } catch { /* ignora */ }
        }, 50)
      }
    }
  }
})()
