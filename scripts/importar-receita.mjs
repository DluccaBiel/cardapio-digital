// Importa clínicas odontológicas (CNAE 8630-5/04, ativas) do DF e entorno a partir da base aberta de CNPJ
// da Receita Federal e envia ao Undercut (menu Prospecção → Radar), sem repetir telefone.
//
// 1. Baixe no navegador (página "Dados Abertos do CNPJ" da Receita, mês mais recente) para infra\receita\dados\:
//      Estabelecimentos0.zip … Estabelecimentos9.zip, Empresas0.zip … Empresas9.zip,
//      Socios0.zip … Socios9.zip e Municipios.zip   (≈ 5 GB no total; a pasta está no .gitignore)
// 2. Confira sem gravar:   node scripts/importar-receita.mjs --conferir
// 3. Envie ao Undercut:    node scripts/importar-receita.mjs [--ws <slug>]
//
// Lê os .zip em fluxo (tar do Windows), sem descompactar no disco. A chave de envio (CRON_TICK_SECRET) vem de
// infra\evolution-local\.env, criada pelo iniciar-whatsapp.ps1 — nunca é exibida.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const DRY = args.includes('--conferir')
const DIR = opt('--pasta') ?? join(process.cwd(), 'infra', 'receita', 'dados')
const HUB = (opt('--hub') ?? 'https://undercuthub.vercel.app').replace(/\/+$/, '')
const WS = opt('--ws')
const CNAE = '8630504'
const ENTORNO_GO = ['VALPARAISO DE GOIAS', 'LUZIANIA', 'AGUAS LINDAS DE GOIAS', 'FORMOSA', 'NOVO GAMA', 'CIDADE OCIDENTAL', 'SANTO ANTONIO DO DESCOBERTO', 'PLANALTINA', 'CRISTALINA', 'ALEXANIA']

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim()
const title = (s) => String(s ?? '').toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (w) => w.toLowerCase()).trim()

if (!existsSync(DIR)) {
  console.error(`Pasta não encontrada: ${DIR}\nBaixe os arquivos da Receita para ela (veja o topo deste script).`)
  process.exit(1)
}
const zips = (prefix) => readdirSync(DIR).filter((f) => new RegExp(`^${prefix}\\d*\\.zip$`, 'i').test(f)).sort().map((f) => join(DIR, f))
for (const p of ['Estabelecimentos', 'Empresas', 'Socios', 'Municipios']) {
  if (!zips(p).length) { console.error(`Falta ${p}*.zip em ${DIR}`); process.exit(1) }
}

/** Linhas do CSV (latin1, ';', aspas) de dentro do zip, em fluxo. */
async function* rows(zip) {
  // Windows: tar.exe do sistema (bsdtar, lê .zip). Linux/Mac: unzip -p.
  const [cmd, argv] = process.platform === 'win32' ? [join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'), ['-xOf', zip]] : ['unzip', ['-p', zip]]
  const tar = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'ignore'] })
  tar.stdout.setEncoding('latin1')
  const rl = createInterface({ input: tar.stdout, crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line) continue
    yield line.replace(/^"|"$/g, '').split('";"')
  }
}

// 1) Municípios (código da Receita → nome)
const mun = new Map()
for (const z of zips('Municipios')) for await (const r of rows(z)) mun.set(r[0], norm(r[1]))
const wanted = new Set(ENTORNO_GO)
console.log(`Municípios: ${mun.size}`)

// 2) Estabelecimentos ativos com CNAE de odontologia no DF/entorno
const estab = new Map() // cnpj → dados
for (const z of zips('Estabelecimentos')) {
  let n = 0
  for await (const r of rows(z)) {
    if (r[11] !== CNAE || r[5] !== '02') continue
    const uf = r[19]
    const city = mun.get(r[20]) ?? ''
    if (!(uf === 'DF' || (uf === 'GO' && wanted.has(city)))) continue
    const phones = [[r[21], r[22]], [r[23], r[24]]].map(([ddd, tel]) => `${ddd ?? ''}${tel ?? ''}`.replace(/\D/g, '')).filter((d) => d.length === 10 || d.length === 11)
    const mobile = phones.find((d) => d.length === 11 && d[2] === '9') ?? phones.find((d) => d.length === 10 && /[6-9]/.test(d[2]))
    const phone = mobile ?? phones[0]
    if (!phone) continue
    const cnpj = `${r[0]}${r[1]}${r[2]}`
    const ini = r[10]
    estab.set(cnpj, {
      basico: r[0],
      cnpj,
      fantasia: r[4],
      phone: `55${phone.length === 10 && /[6-9]/.test(phone[2]) ? phone.slice(0, 2) + '9' + phone.slice(2) : phone}`,
      city: uf === 'DF' ? title(r[17]) || 'Brasília' : title(city),
      uf,
      address: [title(`${r[13]} ${r[14]}`), r[15] && r[15] !== 'S/N' ? r[15] : null, title(r[17])].filter(Boolean).join(', ').slice(0, 200) || null,
      email: r[27] ? r[27].toLowerCase() : null,
      openedAt: /^\d{8}$/.test(ini) ? `${ini.slice(0, 4)}-${ini.slice(4, 6)}-${ini.slice(6, 8)}` : null,
    })
    n++
  }
  console.log(`${z.split(/[\\/]/).pop()}: +${n}`)
}
const basicos = new Set([...estab.values()].map((e) => e.basico))
console.log(`Clínicas com telefone no DF/entorno: ${estab.size}`)

// 3) Empresas (razão social, capital, porte) e Sócios
const emp = new Map()
const PORTE = { '01': 'Microempresa', '03': 'Empresa de pequeno porte', '05': 'Demais' }
for (const z of zips('Empresas')) for await (const r of rows(z)) if (basicos.has(r[0])) emp.set(r[0], { razao: r[1], capital: Number(String(r[4]).replace(/\./g, '').replace(',', '.')) || null, size: PORTE[r[5]] ?? null })
const socios = new Map()
for (const z of zips('Socios')) for await (const r of rows(z)) {
  if (!basicos.has(r[0]) || r[1] !== '2') continue
  const list = socios.get(r[0]) ?? []
  if (list.length < 3) list.push(title(r[2]))
  socios.set(r[0], list)
}

// 4) Monta e envia (telefone único)
const byPhone = new Map()
for (const e of estab.values()) {
  if (byPhone.has(e.phone)) continue
  const em = emp.get(e.basico)
  const name = title(e.fantasia || em?.razao || '').slice(0, 200)
  if (!name) continue
  byPhone.set(e.phone, { cnpj: e.cnpj, name, phone: e.phone, city: e.city.slice(0, 80) || null, uf: e.uf, address: e.address, email: e.email, partners: socios.get(e.basico) ?? [], openedAt: e.openedAt, capital: em?.capital ?? null, size: em?.size ?? null })
}
const leads = [...byPhone.values()]
console.log(`Prontas para o Radar: ${leads.length} (telefones únicos)`)
if (DRY) {
  for (const l of leads.slice(0, 5)) console.log(` · ${l.name} — ${l.city}/${l.uf}${l.partners.length ? ` — sócios: ${l.partners.length}` : ''}`)
  console.log('Conferência apenas — nada foi enviado. Rode sem --conferir para enviar.')
  process.exit(0)
}

const envFile = join(process.cwd(), 'infra', 'evolution-local', '.env')
const tick = existsSync(envFile) ? (readFileSync(envFile, 'utf8').match(/^CRON_TICK_SECRET=(\w+)/m) ?? [])[1] : null
if (!tick) { console.error('Chave de envio não encontrada: rode antes o iniciar-whatsapp.ps1 (ele cria CRON_TICK_SECRET).'); process.exit(1) }
let created = 0
for (let i = 0; i < leads.length; i += 200) {
  const res = await fetch(`${HUB}/api/leads/import${WS ? `?ws=${encodeURIComponent(WS)}` : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tick}` }, body: JSON.stringify({ leads: leads.slice(i, i + 200) }) })
  const j = await res.json().catch(() => null)
  if (!j?.ok) { console.error(`Falhou no lote ${i / 200 + 1}: ${j?.error ?? `HTTP ${res.status}`}`); process.exit(1) }
  created += j.created
  process.stdout.write(`\rEnviadas ${Math.min(i + 200, leads.length)}/${leads.length} · novas na base: ${created}`)
}
console.log(`\nPronto: ${created} clínicas novas no Radar (as repetidas foram ignoradas).`)
