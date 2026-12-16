import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const auditCalls: any[] = []
vi.mock('../lib/audit', () => ({ audit: vi.fn(async (e: any) => void auditCalls.push(e)) }))

import { activate, ACTIVATE_REQUEST, pendingActivation } from '../lib/whatsapp/activate'

/** Banco falso: só o que activate/refreshStatus usam. */
function fakeDb(opts: { recentRequest?: boolean; requests?: { created_at: string }[] } = {}) {
  const upserts: any[] = []
  const db: any = {
    upserts,
    from(table: string) {
      const q: any = {
        _table: table,
        select: () => q,
        eq: () => q,
        gte: () => q,
        order: () => q,
        limit: async () => ({ data: table === 'audit_log' ? (opts.requests ?? (opts.recentRequest ? [{ id: 1 }] : [])) : [] }),
        maybeSingle: async () => ({ data: upserts.length ? { workspace_id: 'ws', ...upserts.reduce((a, b) => ({ ...a, ...b }), {}) } : null }),
        upsert: (row: any) => {
          upserts.push(row)
          return q
        },
      }
      return q
    },
  }
  return db
}

type Route = (u: string) => { status?: number; json: unknown } | 'down'
function stubEvo(route: Route) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url)
      calls.push(u.replace('https://evo.test', ''))
      const r = route(u)
      if (r === 'down') throw new TypeError('fetch failed')
      return new Response(JSON.stringify(r.json), { status: r.status ?? 200 })
    }),
  )
  return calls
}

const deps = () => {
  let t = 0
  return { sleep: async (ms: number) => void (t += ms), now: () => t }
}

describe('Ativar WhatsApp', () => {
  beforeEach(() => {
    process.env.EVOLUTION_API_URL = 'https://evo.test'
    process.env.EVOLUTION_API_KEY = 'chave-teste'
    auditCalls.length = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.EVOLUTION_API_URL
    delete process.env.EVOLUTION_API_KEY
  })

  it('sessão caída volta com a sessão salva, sem QR e sem pedir ao PC', async () => {
    let connected = false
    const calls = stubEvo((u) => {
      if (u.includes('/instance/connect/')) {
        connected = true
        return { json: { instance: { state: 'connecting' } } }
      }
      if (u.includes('/instance/connectionState/')) return { json: { instance: { state: connected ? 'open' : 'close' } } }
      if (u.includes('/instance/fetchInstances')) return { json: [{ name: 'x', connectionStatus: connected ? 'open' : 'close', ownerJid: '5561999990000@s.whatsapp.net' }] }
      return { json: {} }
    })
    const r = await activate(fakeDb(), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('ready')
    expect(r.askedPc).toBe(false)
    expect(auditCalls).toHaveLength(0)
    expect(calls.some((c) => c.startsWith('/instance/connect/'))).toBe(true)
    expect(r.live.session?.status).toBe('ready')
  })

  it('já conectado: não chama connect', async () => {
    const calls = stubEvo((u) => {
      if (u.includes('/instance/connectionState/')) return { json: { instance: { state: 'open' } } }
      if (u.includes('/instance/fetchInstances')) return { json: [{ name: 'x', connectionStatus: 'open' }] }
      return { json: {} }
    })
    const r = await activate(fakeDb(), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('ready')
    expect(calls.some((c) => c.includes('/instance/connect/'))).toBe(false)
  })

  it('servidor fora do ar: pede ao computador do WhatsApp (uma vez) e nunca diz conectado', async () => {
    stubEvo(() => 'down')
    const r = await activate(fakeDb(), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('pc')
    expect(r.askedPc).toBe(true)
    expect(auditCalls).toHaveLength(1)
    expect(auditCalls[0]).toMatchObject({ action: ACTIVATE_REQUEST, workspaceId: 'ws-1', actorId: 'u1' })
    expect(r.live.apiOnline).toBe(false)
  })

  it('conferindo de novo (request=false) não registra outro pedido; pedido recente não duplica', async () => {
    stubEvo(() => 'down')
    await activate(fakeDb(), 'ws-1', { request: false, actorId: 'u1' }, deps())
    await activate(fakeDb({ recentRequest: true }), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(auditCalls).toHaveLength(0)
  })

  it('celular desvinculou: devolve o QR para ler', async () => {
    stubEvo((u) => {
      if (u.includes('/instance/connect/')) return { json: { base64: 'data:image/png;base64,QQQ' } }
      if (u.includes('/instance/connectionState/')) return { json: { instance: { state: 'connecting' } } }
      if (u.includes('/instance/fetchInstances')) return { json: [{ name: 'x', connectionStatus: 'connecting' }] }
      return { json: {} }
    })
    // estado inicial "close" para pedir connect
    let first = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        if (u.includes('/instance/connectionState/') && first) {
          first = false
          return new Response(JSON.stringify({ instance: { state: 'close' } }))
        }
        if (u.includes('/instance/connect/')) return new Response(JSON.stringify({ base64: 'data:image/png;base64,QQQ' }))
        if (u.includes('/instance/connectionState/')) return new Response(JSON.stringify({ instance: { state: 'connecting' } }))
        if (u.includes('/instance/fetchInstances')) return new Response(JSON.stringify([{ name: 'x', connectionStatus: 'connecting' }]))
        return new Response('{}')
      }),
    )
    const db = fakeDb()
    const r = await activate(db, 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('qr')
    expect(db.upserts.some((x: any) => x.qr_data_url === 'data:image/png;base64,QQQ')).toBe(true)
    expect(auditCalls).toHaveLength(0)
  })

  it('preso em "conectando" sem QR: pede ao PC reiniciar a Evolution', async () => {
    stubEvo((u) => {
      if (u.includes('/instance/connectionState/')) return { json: { instance: { state: 'connecting' } } }
      if (u.includes('/instance/fetchInstances')) return { json: [{ name: 'x', connectionStatus: 'connecting' }] }
      return { json: {} }
    })
    const r = await activate(fakeDb(), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('connecting')
    expect(auditCalls).toHaveLength(1)
  })

  it('sem servidor configurado não chama a rede', async () => {
    delete process.env.EVOLUTION_API_URL
    const calls = stubEvo(() => ({ json: {} }))
    const r = await activate(fakeDb(), 'ws-1', { request: true, actorId: 'u1' }, deps())
    expect(r.phase).toBe('not_configured')
    expect(calls).toHaveLength(0)
  })

  it('cron devolve o pedido pendente (só a data/hora)', async () => {
    expect(await pendingActivation(fakeDb({ requests: [{ created_at: '2026-12-16T12:00:00Z' }] }))).toBe('2026-12-16T12:00:00Z')
    expect(await pendingActivation(fakeDb({ requests: [] }))).toBeNull()
  })
})
