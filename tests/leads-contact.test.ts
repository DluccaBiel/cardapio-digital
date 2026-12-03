import fs from 'node:fs'
import vm from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => ({ lead: {} as any, ticks: [] as any[] }))
vi.mock('@vercel/functions', () => ({ waitUntil: (p: Promise<unknown>) => p }))
vi.mock('../lib/audit', () => ({ audit: async () => {} }))
vi.mock('../lib/leads/queue', async (orig) => ({ ...(await orig<any>()), leadsTick: async (_d: any, _w: any, o: any) => void st.ticks.push(o) }))
vi.mock('../lib/supabaseAdmin', () => ({
  createAdminClient: () => ({
    from: () => {
      let patch: any = null
      const f: Record<string, unknown> = {}
      const b: any = {
        select: () => (patch ? Promise.resolve({ data: f.status === st.lead.status ? [Object.assign(st.lead, patch)] : [] }) : b),
        update: (p: any) => ((patch = p), b),
        eq: (k: string, v: unknown) => ((f[k] = v), b),
        maybeSingle: async () => ({ data: structuredClone(st.lead) }),
      }
      return b
    },
  }),
}))

import { contactOwner, contactSig, contactUrl } from '../lib/leads/contact'
import { nextRecipient } from '../lib/leads/queue'
import { leadBriefingEmail } from '../lib/leads/briefing'
import { GET, POST } from '../app/api/leads/[id]/contato/route'

const id = '11111111-1111-4111-8111-111111111111'
const team = ['a@x.com', 'b@x.com', 'c@x.com']
const req = (email: string, c: any, method = 'POST') => new Request(contactUrl(id, email, c)!, { method })
const p = { params: { id } }

beforeEach(() => {
  process.env.LEADS_MAIL_TOKEN = 'a'.repeat(64)
  st.ticks = []
  st.lead = { id, workspace_id: 'w', name: 'Clínica <X>', phone: '5561999990000', category: null, city: null, uf: null, address: null, website: null, status: 'na_fila', qualification: { enviada_para: team } }
})
afterEach(() => void delete process.env.LEADS_MAIL_TOKEN)

describe('contato exclusivo', () => {
  it('assinatura identifica a pessoa e o canal; e-mail não vai na URL', () => {
    expect(contactOwner(id, team, 'ligar', contactSig(id, 'b@x.com', 'ligar')!)).toBe('b@x.com')
    expect(contactOwner(id, team, 'whatsapp', contactSig(id, 'b@x.com', 'ligar')!)).toBeNull()
    expect(contactOwner(id, team, 'ligar', contactSig(id, 'z@x.com', 'ligar')!)).toBeNull()
    expect(contactUrl(id, 'b@x.com', 'ligar')).not.toContain('x.com')
  })

  it('abrir o link (GET) não reserva nem mostra o telefone', async () => {
    const html = await (await GET(req('a@x.com', 'ligar', 'GET'), p)).text()
    expect(st.lead.status).toBe('na_fila')
    expect(html).not.toContain('99999')
    expect(html).not.toContain('<X>')
  })

  it('ficha antiga (vários): o primeiro fica, os outros são bloqueados e cada um recebe uma diferente', async () => {
    const r = await POST(req('b@x.com', 'whatsapp'), p)
    expect(r.status).toBe(303)
    expect(r.headers.get('location')).toMatch(/^https:\/\/wa\.me\/5561999990000/)
    expect(st.lead).toMatchObject({ status: 'contatado', qualification: { contato_por: 'b@x.com', contato_canal: 'whatsapp' } })
    await new Promise((r) => setTimeout(r))
    expect(st.ticks).toEqual([{ to: ['a@x.com'] }, { to: ['c@x.com'] }])
    const lost = await POST(req('a@x.com', 'ligar'), p)
    const html = await lost.text()
    expect(lost.status).toBe(409)
    expect(html).toContain('b@x.com')
    expect(html).not.toContain('99999')
    expect((await POST(req('b@x.com', 'ligar'), p)).status).toBe(200) // o dono pode ligar depois
    expect(st.ticks).toHaveLength(2)
  })

  it('dois cliques ao mesmo tempo: só um ganha', async () => {
    const rs = await Promise.all([POST(req('a@x.com', 'ligar'), p), POST(req('c@x.com', 'ligar'), p)])
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409])
  })

  it('rodízio: ficha de uma pessoa repõe para ela, uma vez', async () => {
    st.lead.qualification.enviada_para = ['c@x.com']
    expect((await POST(req('a@x.com', 'ligar'), p)).status).toBe(403)
    await POST(req('c@x.com', 'ligar'), p)
    await POST(req('c@x.com', 'whatsapp'), p)
    await new Promise((r) => setTimeout(r))
    expect(st.ticks).toEqual([{ to: ['c@x.com'] }])
  })

  it('a vez é de quem recebeu menos hoje', () => {
    expect(nextRecipient(team, [])).toBe('a@x.com')
    expect(nextRecipient(team, [['a@x.com'], ['b@x.com']])).toBe('c@x.com')
    expect(nextRecipient(team, [['a@x.com'], ['b@x.com'], ['c@x.com'], ['a@x.com']])).toBe('b@x.com')
    expect(nextRecipient([], [])).toBeNull()
  })

  it('assinatura falsa e clínica descartada são recusadas', async () => {
    expect((await POST(new Request(`http://x/api?c=ligar&s=${'0'.repeat(40)}`, { method: 'POST' }), p)).status).toBe(403)
    st.lead.status = 'invalido'
    expect((await POST(req('a@x.com', 'ligar'), p)).status).toBe(409)
  })

  it('e-mail com botões pessoais não traz o telefone', () => {
    const m = leadBriefingEmail({ name: 'X', phone: '5561999990000' }, { callLink: 'https://h/l', whatsappLink: 'https://h/w', attendedUrl: 'https://h/a' })
    for (const s of [m.html, m.text]) {
      expect(s).not.toMatch(/99999-0000|5561999990000/)
      expect(s).toContain('https://h/l')
    }
  })
})

describe('Apps Script', () => {
  const run = (body: object, quota = 50) => {
    const sent: any[] = []
    const ctx: any = {
      UNDERCUT_TOKEN_: 't',
      UNDERCUT_DESTINATARIOS_: ['b@x.com', 'c@x.com'],
      Session: { getEffectiveUser: () => ({ getEmail: () => 'A@x.com' }) },
      MailApp: { getRemainingDailyQuota: () => quota, sendEmail: (m: any) => sent.push(m) },
      Logger: { log() {} },
      ContentService: { MimeType: {}, createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) }) },
    }
    vm.runInNewContext(fs.readFileSync('infra/fichas-leads/Codigo.js', 'utf8'), ctx)
    return { out: ctx.doPost({ postData: { contents: JSON.stringify(body) } }), sent }
  }
  const msg = (to: string) => ({ to, html: `<p>${to}</p>`, text: to })

  it('um e-mail por pessoa; recusa token errado, endereço de fora e falta de cota', () => {
    expect(run({ token: 't', action: 'equipe' }).out.emails).toEqual(['a@x.com', 'b@x.com', 'c@x.com'])
    expect(run({ token: 'n', action: 'equipe' }).out.ok).toBe(false)
    expect(run({ token: 't', subject: 's', messages: [msg('a@x.com'), msg('c@x.com')] }).sent.map((m) => m.to)).toEqual(['a@x.com', 'c@x.com'])
    expect(run({ token: 't', subject: 's', messages: [msg('a@x.com'), msg('fora@y.com')] })).toMatchObject({ out: { ok: false }, sent: [] })
    expect(run({ token: 't', subject: 's', messages: [msg('a@x.com')] }, 0).out.error).toMatch(/cota/)
    expect(run({ token: 't', subject: 's', html: 'x' }).sent).toHaveLength(1) // formato antigo
  })
})
