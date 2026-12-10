import { beforeEach, describe, expect, it, vi } from 'vitest'

// Banco e WhatsApp falsos: nada sai da máquina.
const rows: any[] = []
const sent: { to: string; text: string }[] = []
let open = true

function table(name: string) {
  const f: any = { filters: [] as [string, any][], gte: null as any, patch: null as any, head: false }
  const q: any = {
    select: (_: string, o?: any) => ((f.head = Boolean(o?.head)), q),
    eq: (k: string, v: any) => (f.filters.push([k, v]), q),
    gte: (_k: string, v: any) => ((f.gte = v), q),
    order: () => q,
    limit: () => q,
    match: () => rows.filter((r) => f.filters.every(([k, v]: any) => r[k] === v) && (!f.gte || r.created_at >= f.gte)),
    maybeSingle: async () => (name === 'workspaces' ? { data: f.filters[0][1] === 'adm' ? { id: 'ws-1' } : null } : { data: q.match()[0] ?? null }),
    insert: (r: any) => {
      const row = { ...r, id: 'lead-' + (rows.length + 1), created_at: new Date().toISOString(), notified_at: null }
      rows.push(row)
      return { select: () => ({ single: async () => ({ data: { id: row.id }, error: null }) }) }
    },
    update: (p: any) => ((f.patch = p), q),
    then: (res: any) => {
      if (f.patch) q.match().forEach((r: any) => Object.assign(r, f.patch))
      return Promise.resolve(f.head ? { count: q.match().length } : { data: q.match() }).then(res)
    },
  }
  return q
}

vi.mock('../lib/supabaseAdmin', () => ({ createAdminClient: () => ({ from: (n: string) => table(n) }) }))
const mails: string[] = []
vi.mock('../lib/leads/queue', () => ({ sendTeamMail: async (subject: string) => (mails.push(subject), { ok: true }) }))
vi.mock('../lib/audit', () => ({ audit: async () => undefined }))
vi.mock('../lib/whatsapp/dispatch', () => ({ ensureOpen: async () => open }))
vi.mock('../lib/whatsapp/evolution', async (orig) => ({
  ...(await orig<any>()),
  inviteInfo: async (_n: string, code: string) => ({ jid: `grp-${code}@g.us`, subject: 'Leads' }),
  sendText: async (_n: string, to: string, text: string) => void sent.push({ to, text }),
}))

import { OPTIONS, POST } from '../app/api/lp/lead/route'
const ORIGIN = 'https://antigraviti-pied.vercel.app'
const lead = { nome: 'Ana Souza', telefone: '(61) 99999-1234', clinica: 'Sorriso', cidade: 'Brasília', procedimento: 'Facetas ou lentes', faturamento: 'R$ 50 a 100 mil', verba: 'R$ 1 a 3 mil', prazo: 'Agora', nivel: 'quente', pagina: '/facetas', origem: { utm_source: 'meta' }, site: '' }
const req = (body: unknown, origin = ORIGIN) => new Request('https://hub.test/api/lp/lead', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('POST /api/lp/lead', () => {
  beforeEach(() => {
    rows.length = 0
    sent.length = 0
    open = true
    process.env.LP_LEADS_WORKSPACE = 'adm'
    process.env.LP_LEADS_GROUP = 'https://chat.whatsapp.com/IwTBR8I4QSn8PdXPjs9wgb'
  })

  it('recusa outra origem', async () => {
    expect((await POST(req(lead, 'https://golpe.test'))).status).toBe(403)
    expect((await OPTIONS(new Request('https://hub.test', { method: 'OPTIONS', headers: { origin: ORIGIN } }))).status).toBe(204)
  })
  it('guarda o lead e manda a ficha no grupo do convite', async () => {
    const r = await POST(req(lead))
    expect(await r.json()).toEqual({ ok: true, whatsapp: true, email: false })
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ workspace_id: 'ws-1', phone: '61999991234', level: 'A', score: 7, budget: 'R$ 1 a 3 mil', utm: { utm_source: 'meta' } })
    expect(rows[0].notified_at).toBeTruthy()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toBe('grp-IwTBR8I4QSn8PdXPjs9wgb@g.us')
    expect(sent[0]!.text).toContain('Ana Souza')
  })
  it('mesmo telefone em seguida não duplica nem avisa de novo', async () => {
    await POST(req(lead))
    const r = await POST(req({ ...lead, verba: 'Acima de R$ 3 mil' }))
    expect((await r.json()).repetido).toBe(true)
    expect(rows).toHaveLength(1)
    expect(rows[0].budget).toBe('Acima de R$ 3 mil')
    expect(sent).toHaveLength(1)
  })
  it('WhatsApp fora do ar: guarda e anota o motivo', async () => {
    open = false
    const r = await POST(req(lead))
    expect(await r.json()).toEqual({ ok: true, whatsapp: false, email: true })
    expect(rows[0].notified_at).toBeNull()
    expect(rows[0].notify_error).toContain('desconectado')
    expect(rows[0].notify_error).toContain('E-mail enviado')
    expect(mails.at(-1)).toContain('chame agora')
  })
  it('robô (isca preenchida) e dados ruins não gravam', async () => {
    expect((await (await POST(req({ ...lead, site: 'http://spam' }))).json()).ok).toBe(true)
    expect((await POST(req({ ...lead, telefone: '12' }))).status).toBe(400)
    expect((await POST(req({ ...lead, nome: '' }))).status).toBe(400)
    expect(rows).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })
  it('sem workspace configurado responde 503', async () => {
    delete process.env.LP_LEADS_WORKSPACE
    expect((await POST(req(lead))).status).toBe(503)
  })
})
