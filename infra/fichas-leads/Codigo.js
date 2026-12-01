/**
 * Undercut — Fichas de leads (Apps Script na conta Google do Gabriel; projeto separado do Nexo).
 *
 * Recebe do Undercut (POST com token) a ficha HTML de um lead e envia por e-mail para o dono deste
 * script (Session.getEffectiveUser) e para a equipe fixa em UNDERCUT_DESTINATARIOS_ (zz_token.js, fora do
 * git). O Undercut nunca escolhe o destinatário: não existe campo "para" no pedido.
 * Cota do Gmail conta POR DESTINATÁRIO: com 2 pessoas, cada ficha gasta 2 envios.
 *
 * O token fica em zz_token.js (gerado por configurar.ps1, fora do git) e na Vercel (LEADS_MAIL_TOKEN).
 */

function doPost(e) {
  var body
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}')
  } catch (x) {
    return saida_({ ok: false, error: 'json inválido' })
  }
  if (typeof UNDERCUT_TOKEN_ === 'undefined' || !UNDERCUT_TOKEN_ || body.token !== UNDERCUT_TOKEN_) {
    return saida_({ ok: false, error: 'não autorizado' })
  }
  var subject = String(body.subject || '').slice(0, 200)
  var html = String(body.html || '')
  var text = String(body.text || '').slice(0, 20000)
  if (!subject || !html || html.length > 400000) return saida_({ ok: false, error: 'assunto ou conteúdo inválido' })

  var para = [Session.getEffectiveUser().getEmail()].concat(equipe_())
  if (MailApp.getRemainingDailyQuota() < para.length) return saida_({ ok: false, error: 'cota diária do Gmail esgotada' })
  MailApp.sendEmail({ to: para.join(','), subject: subject, htmlBody: html, body: text || subject, name: 'Undercut — Prospecção' })
  return saida_({ ok: true, restanteHoje: MailApp.getRemainingDailyQuota() })
}

/** Teste de vida (GET no endereço /exec). */
function doGet() {
  return saida_({ ok: true, servico: 'undercut-fichas-leads' })
}

/** Equipe que também recebe as fichas (lista fixa em zz_token.js). */
function equipe_() {
  if (typeof UNDERCUT_DESTINATARIOS_ === 'undefined' || !UNDERCUT_DESTINATARIOS_) return []
  return UNDERCUT_DESTINATARIOS_.filter(function (e) {
    return /^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$/i.test(String(e))
  }).slice(0, 5)
}

function saida_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON)
}

/** Rode UMA vez no editor (Executar) para o Google pedir a permissão de envio de e-mail. */
function autorizar() {
  Logger.log('Envio liberado. Restam hoje: ' + MailApp.getRemainingDailyQuota() + ' e-mails.')
}

// ---------------------------------------------------------------------------
// Relógio do Radar de leads (sempre ligado, no servidor do Google — como o Nexo)
// A cada 5 min avisa o Undercut; ele decide se é hora (janela, limite do dia, intervalo) e manda a ficha.
// O token do relógio (UNDERCUT_TICK_) fica em zz_token.js e na Vercel (CRON_TICK_SECRET).
// ---------------------------------------------------------------------------
var UNDERCUT_HUB_ = 'https://undercuthub.vercel.app'

function relogio() {
  if (typeof UNDERCUT_TICK_ === 'undefined' || !UNDERCUT_TICK_) return
  var r = UrlFetchApp.fetch(UNDERCUT_HUB_ + '/api/cron/leads', {
    method: 'post',
    headers: { Authorization: 'Bearer ' + UNDERCUT_TICK_ },
    muteHttpExceptions: true,
    followRedirects: true,
  })
  if (r.getResponseCode() !== 200) Logger.log('Undercut respondeu ' + r.getResponseCode())
}

/** Rode UMA vez no editor (Executar): autoriza e liga o gatilho de 5 em 5 minutos. */
function ligarRelogio() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'relogio') ScriptApp.deleteTrigger(t)
  })
  ScriptApp.newTrigger('relogio').timeBased().everyMinutes(5).create()
  relogio()
  Logger.log('Relógio ligado: a cada 5 min. E-mails restantes hoje: ' + MailApp.getRemainingDailyQuota())
}

/** Para o relógio (o Radar também pode ser pausado no menu Prospecção). */
function desligarRelogio() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'relogio') ScriptApp.deleteTrigger(t)
  })
}
