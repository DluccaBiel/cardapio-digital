import { afterEach, describe, expect, it, vi } from 'vitest'
import { spDate } from '../lib/meta/api'
import { graphGet } from '../lib/meta/graph'
import { readMetrics } from '../lib/meta/sync'

process.env.META_APP_SECRET ||= 'segredo-de-teste'
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('leitura da Meta', () => {
  it('limite de chamadas: espera e tenta de novo em vez de desistir', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(400, { error: { code: 17, message: 'User request limit reached' } })).mockResolvedValueOnce(reply(200, { ok: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(graphGet('https://graph.facebook.com/v21.0/act_1')).resolves.toEqual({ ok: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  }, 10_000)

  it('erro de permissão não é repetido', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(400, { error: { code: 200, message: 'no' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(graphGet('https://graph.facebook.com/v21.0/act_1')).rejects.toThrow(/permissão/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('falha nas métricas vira motivo (nunca zeros inventados); conta encerrada nem consulta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(400, { error: { code: 100, message: 'x' } })))
    const r = await readMetrics('t', { external_account_id: 'act_1', account_status_code: 1, timezone: 'America/Sao_Paulo', spend_month: 50 })
    expect(r).toEqual({ error: expect.stringMatching(/^Métricas não lidas:/) })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const closed = await readMetrics('t', { external_account_id: 'act_2', account_status_code: 101, timezone: null, spend_month: 12 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect('extra' in closed && closed.extra.spend_month).toBe(12)
  })

  it('dias contados no fuso da conta', () => {
    const at = new Date('2026-12-08T02:30:00Z') // 23:30 de 07/12 em São Paulo
    expect(spDate(0, at)).toBe('2026-12-07')
    expect(spDate(0, at, 'Europe/Lisbon')).toBe('2026-12-08')
    expect(spDate(0, at, 'Fuso/Invalido')).toBe('2026-12-07')
  })
})
