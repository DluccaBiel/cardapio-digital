// Envia UMA ficha de lead de TESTE para o seu Gmail e a equipe fixa (UNDERCUT_DESTINATARIOS_) (via Apps Script "Undercut — Fichas de leads").
// Usa um consultório odontológico real do DF com telefone público no OpenStreetMap (dados abertos).
// Uso: npm run fichas:teste   (depois de npm run fichas:configurar e de autorizar no editor)
import { readFileSync } from 'node:fs'
import { leadBriefingEmail } from '../lib/leads/briefing.ts'
import { normalizeBrPhone } from '../lib/sdr/providers/osm.ts'

const dir = new URL('../infra/fichas-leads/', import.meta.url)
let deploy, token
try {
  deploy = JSON.parse(readFileSync(new URL('.deploy.json', dir), 'utf8'))
  token = (readFileSync(new URL('zz_token.js', dir), 'utf8').match(/'([0-9a-f]{64})'/) || [])[1]
} catch {
  console.error('Rode antes: npm run fichas:configurar')
  process.exit(1)
}
if (!deploy?.url || !token) {
  console.error('Configuração incompleta — rode: npm run fichas:configurar')
  process.exit(1)
}

const UA = 'UndercutHub/1.0 (+https://undercuthub.vercel.app)'
async function dentistaDoDF() {
  const geo = await (await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=br&limit=3&q=Distrito%20Federal', { headers: { 'User-Agent': UA } })).json()
  const df = geo.find((r) => r.osm_type === 'relation')
  const [S, N, W, E] = df.boundingbox
  await new Promise((r) => setTimeout(r, 1200))
  const qs = new URLSearchParams({ q: 'dentist', format: 'jsonv2', countrycodes: 'br', limit: '50', extratags: '1', addressdetails: '1', bounded: '1', viewbox: [W, N, E, S].join(',') })
  const rows = await (await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, { headers: { 'User-Agent': UA } })).json()
  for (const r of rows) {
    const t = r.extratags || {}
    const phone = normalizeBrPhone(t['contact:whatsapp'] || t.mobile || t['contact:mobile'] || t.phone || t['contact:phone'])
    if (!phone || !r.name) continue
    const a = r.address || {}
    return {
      name: r.name,
      category: 'Clínica odontológica',
      city: a.suburb || a.city_district || a.city || 'Brasília',
      uf: 'DF',
      address: [a.road, a.house_number, a.suburb].filter(Boolean).join(', ') || null,
      phone,
      website: t.website || t['contact:website'] || null,
      instagram: t['contact:instagram'] || null,
      sources: ['OpenStreetMap'],
    }
  }
  return null
}

const lead = await dentistaDoDF().catch(() => null)
if (!lead) {
  console.error('Não achei um consultório com telefone agora (serviço de mapas). Tente de novo em instantes.')
  process.exit(1)
}
const mail = leadBriefingEmail(lead, { test: true })
const res = await fetch(deploy.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, subject: mail.subject, html: mail.html, text: mail.text }), redirect: 'follow' })
const body = await res.text()
let json = null
try { json = JSON.parse(body) } catch {}
if (json?.ok) console.log(`Enviado (você + equipe do zz_token.js): "${mail.subject}" (restam ${json.restanteHoje} envios hoje).`)
else if (/autoriza|authoriz|permission|permiss/i.test(body)) console.error('O Google ainda não autorizou o envio: no editor, escolha "autorizar" e clique em Executar. Depois rode de novo.')
else console.error('Falhou:', json?.error || `HTTP ${res.status}`)
