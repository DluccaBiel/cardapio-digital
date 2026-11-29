import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as evo from '../lib/whatsapp/evolution'
import { brVariants, canSendNow, isOptOut, nextDelayMs, renderMessage } from '../lib/whatsapp/schedule'

type Call = { url: string; method: string; body: any; apikey: string | null }

function mockFetch(routes: Record<string, { status?: number; json: unknown }>) {
  const calls: Call[] = []
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url)
    const headers = new Headers(init.headers)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : null, apikey: headers.get('apikey') })
    const key = Object.keys(routes).find((k) => u.includes(k))
    if (!key) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    const r = routes[key]!
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 })
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

describe('cliente Evolution API', () => {
  beforeEach(() => {
    process.env.EVOLUTION_API_URL = 'https://evo.test/'
    process.env.EVOLUTION_API_KEY = 'chave-teste'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.EVOLUTION_API_URL
    delete process.env.EVOLUTION_API_KEY
  })

  it('sem configuração avisa em vez de chamar a rede', async () => {
    delete process.env.EVOLUTION_API_URL
    await expect(evo.connectionState('x')).rejects.toThrow(/não configurado/)
  })

  it('nome da instância é estável por workspace', () => {
    expect(evo.instanceName('3f2a9c1e-0000-4000-8000-123456789abc')).toBe('undercut-3f2a9c1e00004000')
  })

  it('gera o QR como data URL e manda a apikey', async () => {
    const calls = mockFetch({ '/instance/connect/inst': { json: { base64: 'data:image/png;base64,AAA', count: 1 } } })
    const r = await evo.connect('inst')
    expect(r.qr).toBe('data:image/png;base64,AAA')
    expect(calls[0]!.url).toBe('https://evo.test/instance/connect/inst')
    expect(calls[0]!.apikey).toBe('chave-teste')
  })

  it('base64 sem prefixo vira data URL; conectado não tem QR', async () => {
    mockFetch({ '/instance/connect/a': { json: { base64: 'BBB' } } })
    expect((await evo.connect('a')).qr).toBe('data:image/png;base64,BBB')
    mockFetch({ '/instance/connect/b': { json: { instance: { instanceName: 'b', state: 'open' } } } })
    expect(await evo.connect('b')).toEqual({ qr: null, state: 'open' })
  })

  it('lê o status real e a instância', async () => {
    mockFetch({
      '/instance/connectionState/i': { json: { instance: { instanceName: 'i', state: 'open' } } },
      '/instance/fetchInstances': { json: [{ name: 'i', connectionStatus: 'open', ownerJid: '5561999990000@s.whatsapp.net', profileName: 'Loja' }] },
    })
    expect(await evo.connectionState('i')).toBe('open')
    expect(await evo.fetchInstance('i')).toEqual({ name: 'i', connectionStatus: 'open', ownerJid: '5561999990000@s.whatsapp.net', profileName: 'Loja' })
  })

  it('instância inexistente → null (não lança)', async () => {
    mockFetch({ '/instance/fetchInstances': { status: 404, json: { response: { message: ['not found'] } } } })
    expect(await evo.fetchInstance('nada')).toBeNull()
  })

  it('só grupos (@g.us) entram na lista', async () => {
    mockFetch({
      '/group/fetchAllGroups/i': {
        json: [
          { id: '120363000000000001@g.us', subject: 'Cliente A', size: 5 },
          { id: '5561999990000@s.whatsapp.net', subject: 'contato' },
          { id: '120363000000000002@g.us', subject: 'Cliente B', participants: [1, 2] },
        ],
      },
    })
    expect(await evo.fetchGroups('i')).toEqual([
      { jid: '120363000000000001@g.us', name: 'Cliente A', participants: 5 },
      { jid: '120363000000000002@g.us', name: 'Cliente B', participants: 2 },
    ])
  })

  it('envia imagem para o grupo com legenda', async () => {
    const calls = mockFetch({ '/message/sendMedia/i': { json: { key: { id: '1' } } } })
    await evo.sendImage('i', '120363000000000001@g.us', 'PNG64', 'Relatório')
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.body).toMatchObject({ number: '120363000000000001@g.us', mediatype: 'image', mimetype: 'image/png', media: 'PNG64', caption: 'Relatório' })
  })

  it('demora vira aviso de tempo (não "fora do ar")', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
    }))
    await expect(evo.fetchGroups('i')).rejects.toThrow(/demorou demais/)
  })

  it('chave recusada vira mensagem clara', async () => {
    mockFetch({ '/instance/connectionState/i': { status: 401, json: { message: 'Unauthorized' } } })
    await expect(evo.connectionState('i')).rejects.toThrow(/Chave do servidor do WhatsApp recusada/)
  })

  it('número com WhatsApp → JID; sem → null', async () => {
    mockFetch({ '/chat/whatsappNumbers/i': { json: [{ exists: false, number: '5561999990000' }, { exists: true, jid: '556199990000@s.whatsapp.net', number: '556199990000' }] } })
    expect(await evo.whatsappJid('i', ['5561999990000', '556199990000'])).toBe('556199990000@s.whatsapp.net')
  })
})

describe('regras de envio (sem robô)', () => {
  const base = { status: 'enviando', start_date: '2026-11-01', days_of_week: [1, 2, 3, 4, 5], window_start: '09:00:00', window_end: '18:00:00', next_send_at: null }
  // 2026-11-30 é segunda-feira; 12:00 em São Paulo = 15:00 UTC.
  const monNoon = new Date('2026-11-30T15:00:00Z')

  it('respeita janela, dia e intervalo', () => {
    expect(canSendNow(base, monNoon)).toBe(true)
    expect(canSendNow({ ...base, window_end: '11:00' }, monNoon)).toBe(false)
    expect(canSendNow({ ...base, days_of_week: [0, 6] }, monNoon)).toBe(false)
    expect(canSendNow({ ...base, next_send_at: '2026-11-30T15:05:00Z' }, monNoon)).toBe(false)
    expect(canSendNow({ ...base, status: 'pausada' }, monNoon)).toBe(false)
  })

  it('intervalo nunca abaixo de 20 s', () => {
    expect(nextDelayMs(5, 10, () => 0)).toBe(20_000)
    expect(nextDelayMs(60, 180, () => 1)).toBe(180_000)
  })

  it('opt-out, {nome} e nono dígito', () => {
    expect(isOptOut(' SAIR! ')).toBe(true)
    expect(isOptOut('quero sair daqui')).toBe(false)
    expect(renderMessage('Oi {nome}!', 'Ana')).toBe('Oi Ana!')
    expect(brVariants('5561999990000')).toEqual(['5561999990000', '556199990000'])
  })
})
