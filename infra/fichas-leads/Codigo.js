/**
 * Undercut — Fichas de leads (Apps Script na conta Google do Gabriel; projeto separado do Nexo).
 *
 * Recebe do Undercut (POST com token) a ficha HTML de um lead e envia por e-mail SOMENTE para o
 * dono deste script (Session.getEffectiveUser). Nunca envia para terceiros: não existe campo "para".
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

  var dono = Session.getEffectiveUser().getEmail()
  MailApp.sendEmail({ to: dono, subject: subject, htmlBody: html, body: text || subject, name: 'Undercut — Prospecção' })
  return saida_({ ok: true, restanteHoje: MailApp.getRemainingDailyQuota() })
}

/** Teste de vida (GET no endereço /exec). */
function doGet() {
  return saida_({ ok: true, servico: 'undercut-fichas-leads' })
}

function saida_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON)
}

/** Rode UMA vez no editor (Executar) para o Google pedir a permissão de envio de e-mail. */
function autorizar() {
  Logger.log('Envio liberado. Restam hoje: ' + MailApp.getRemainingDailyQuota() + ' e-mails.')
}
