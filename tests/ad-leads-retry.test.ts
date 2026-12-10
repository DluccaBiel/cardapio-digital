import { beforeEach, describe, expect, it, vi } from 'vitest'

// WhatsApp falso: `open` diz se o servidor está no ar; `sent` guarda as fichas entregues.
let open = true
const sent: string[] = []
vi.mock('../lib/whatsapp/dispatch', () => ({ ensureOpen: async () => open }))
vi.mock('../lib/whatsapp/evolution', async (orig) => ({
  ...(await orig<typeof import('../lib/whatsapp/evolution')>()),
  inviteInfo: async () => ({ jid: '123@g.us', subject: 'Undercut' }),
  sendText: async (_i: string, _j: string, text: string) => {
    sent.push(text)
  },
}))

// Ponte do Gmail falsa: guarda os e-mails do plano B.
const mails: { subject: string; text: string }[] = []
let mailOk = true
vi.mock('../lib/leads/queue', () => ({
  sendTeamMail: async (subject: string, _html: string, text: string) => {
    if (!mailOk) return { ok: false, error: 'fora' }
    mails.push({ subject, text })
    return { ok: true }
  },
}))

import { EMAILED, emailLead, retryUndelivered } from '../lib/leads/ad-leads-send'

type Lead = Record<string, unknown> & { id: string }
let leads: Lead[] = []

/** Banco falso com o mínimo de filtros que o reenvio usa (eq, is, not is null, gte, order, limit). */
function fakeDb() {
  const query = (table: string) => {
    const filters: ((r: Record<string, unknown>) => boolean)[] = []
    let patch: Record<string, unknown> | null = null
    const b = {
      select: () => b,
      update: (p: Record<string, unknown>) => ((patch = p), b),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      not: (c: string, _op: string, _v: unknown) => (filters.push((r) => r[c] != null), b),
      gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
      order: () => b,
      limit: () => b,
      maybeSingle: async () => ({ data: table === 'workspaces' ? { id: 'ws-1' } : null }),
      then: (ok: (v: { data: unknown }) => unknown) => {
        const rows = leads.filter((r) => filters.every((f) => f(r)))
        if (patch) rows.forEach((r) => Object.assign(r, patch))
        return Promise.resolve({ data: rows.map((r) => ({ ...r })) }).then(ok)
      },
    }
    return b
  }
  return { from: query } as never
}

const lead = (id: string, over: Partial<Lead> = {}): Lead => ({
  id,
  workspace_id: 'ws-1',
  name: 'Ana Souza',
  phone: '61999990000',
  clinic: 'Clínica Sorriso',
  city: 'Brasília',
  procedure: 'Facetas de resina',
  revenue: 'R$ 20 a 50 mil',
  budget: 'R$ 1 a 3 mil',
  timeline: 'Agora',
  page: '/facetas',
  utm: { utm_source: 'meta', utm_content: 'ODONTO_VIDEO_V1' },
  notified_at: null,
  notify_error: 'Servidor do WhatsApp fora do ar ou inacessível.',
  created_at: new Date(Date.now() - 60 * 60_000).toISOString(),
  ...over,
})

beforeEach(() => {
  open = true
  mailOk = true
  sent.length = 0
  mails.length = 0
  process.env.LP_LEADS_WORKSPACE = 'undercut'
  process.env.LP_LEADS_GROUP = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp'
})

describe('reenvio dos leads que não chegaram ao grupo', () => {
  it('reenvia o que falhou, marca como entregue e avisa que é reenvio', async () => {
    leads = [lead('a'), lead('b', { notified_at: new Date().toISOString(), notify_error: null })]
    const r = await retryUndelivered(fakeDb())
    expect(r.sent).toBe(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('Reenvio')
    expect(sent[0]).toContain('Ana Souza')
    expect(sent[0]).toContain('ODONTO_VIDEO_V1')
    expect(leads[0]!.notified_at).toBeTruthy()
    expect(leads[0]!.notify_error).toBeNull()
  })

  it('não mexe no lead que está chegando agora (sem erro registrado)', async () => {
    leads = [lead('a', { notify_error: null })]
    expect((await retryUndelivered(fakeDb())).sent).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it('com o WhatsApp ainda fora, guarda o motivo e tenta na próxima volta', async () => {
    open = false
    leads = [lead('a'), lead('b')]
    const r = await retryUndelivered(fakeDb())
    expect(r).toMatchObject({ sent: 0, failed: 1 })
    expect(leads[0]!.notified_at).toBeNull()
    expect(String(leads[0]!.notify_error)).toContain('desconectado')
    open = true
    expect((await retryUndelivered(fakeDb())).sent).toBe(2)
    expect(sent).toHaveLength(2)
  })

  it('ignora leads com mais de 48 h', async () => {
    leads = [lead('a', { created_at: new Date(Date.now() - 49 * 3600_000).toISOString() })]
    expect((await retryUndelivered(fakeDb())).sent).toBe(0)
  })
  it('plano B: com o WhatsApp fora, manda e-mail uma vez só e marca no lead', async () => {
    open = false
    leads = [lead('a')]
    await retryUndelivered(fakeDb())
    expect(mails).toHaveLength(1)
    expect(mails[0]!.subject).toContain('chame agora')
    expect(mails[0]!.text).toContain('NÃO chegou ao grupo')
    expect(String(leads[0]!.notify_error).endsWith(EMAILED)).toBe(true)
    await retryUndelivered(fakeDb())
    expect(mails).toHaveLength(1) // não repete o e-mail
  })

  it('plano B: e-mail falhou na chegada → tenta de novo na próxima volta', async () => {
    open = false
    mailOk = false
    leads = [lead('a')]
    await retryUndelivered(fakeDb())
    expect(mails).toHaveLength(0)
    mailOk = true
    await retryUndelivered(fakeDb())
    expect(mails).toHaveLength(1)
  })

  it('e-mail do plano B tem a ficha e o botão do WhatsApp', async () => {
    const ok = await emailLead({ nome: 'Ana Souza', telefone: '61999990000', clinica: 'Sorriso', cidade: 'Brasília', procedimento: 'Facetas', faturamento: 'Até R$ 20 mil', verba: 'Até R$ 1 mil', prazo: 'Agora', pagina: '/facetas', origem: {}, site: '' }, '61999990000', new Date(), 'WhatsApp desconectado')
    expect(ok).toBe(true)
    expect(mails[0]!.text).toContain('wa.me/5561999990000')
  })
})
