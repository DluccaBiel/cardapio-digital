import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEvent, eventsForNew, fbcFrom, normPhone, normText, sendCrmEvents, STAGE_EVENT, type CrmLead } from '../lib/leads/meta-crm'

const sha = (v: string) => createHash('sha256').update(v).digest('hex')
const lead: CrmLead = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Ana Júlia Souza',
  phone: '61999998888',
  city: 'Brasília - DF',
  level: 'A',
  score: 7,
  utm: { utm_source: 'meta', fbclid: 'ABC123' },
  created_at: '2026-12-07T12:00:00.000Z',
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('CRM → Meta (API de Conversões)', () => {
  it('normaliza e faz hash dos dados pessoais (nunca em claro)', () => {
    expect(normPhone('61999998888')).toBe('5561999998888')
    expect(normPhone('5561999998888')).toBe('5561999998888')
    expect(normText('Júlia ')).toBe('julia')
    const ev = buildEvent(lead, 'Lead', new Date('2026-12-07T12:00:05Z'), { ip: '1.2.3.4', userAgent: 'UA' })
    const ud = ev.user_data as Record<string, unknown>
    expect(ud.ph).toEqual([sha('5561999998888')])
    expect(ud.fn).toEqual([sha('ana')])
    expect(ud.ln).toEqual([sha('souza')])
    expect(ud.ct).toEqual([sha('brasilia')])
    expect(ud.fbc).toBe(`fb.1.${Date.parse(lead.created_at)}.ABC123`)
    expect(ud.client_ip_address).toBe('1.2.3.4')
    expect(JSON.stringify(ev)).not.toContain('61999998888')
    expect(JSON.stringify(ev)).not.toContain('Ana')
    expect(ev).toMatchObject({ action_source: 'system_generated', event_id: `${lead.id}:Lead`, custom_data: { event_source: 'crm', lead_event_source: 'Undercut', lead_level: 'A' } })
  })

  it('etapas do funil viram eventos; descartado não envia', () => {
    expect(eventsForNew('A')).toEqual(['Lead', 'Lead qualificado'])
    expect(eventsForNew('C')).toEqual(['Lead', 'Lead qualificado'])
    expect(STAGE_EVENT.cliente).toBe('Cliente')
    expect(STAGE_EVENT.descartado).toBeNull()
    expect(fbcFrom(null, lead.created_at)).toBeNull()
    expect(fbcFrom({ fbc: 'fb.1.1700000000000.XYZ' }, lead.created_at)).toBe('fb.1.1700000000000.XYZ')
  })

  it('sem META_CAPI_* não chama a Meta', async () => {
    vi.stubEnv('META_CAPI_DATASET_ID', '')
    const f = vi.fn()
    expect(await sendCrmEvents(lead, ['Lead'], {}, f as unknown as typeof fetch)).toEqual({ ok: 'off' })
    expect(f).not.toHaveBeenCalled()
  })

  it('envia ao dataset com o token no corpo e devolve o erro da Meta sem o token', async () => {
    vi.stubEnv('META_CAPI_DATASET_ID', '123456789012345')
    vi.stubEnv('META_CAPI_TOKEN', 'tok_' + 'x'.repeat(40))
    vi.stubEnv('META_CAPI_TEST_CODE', 'TEST123')
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body))
      expect(b.access_token).toMatch(/^tok_/)
      expect(b.test_event_code).toBe('TEST123')
      expect(b.data.map((d: { event_name: string }) => d.event_name)).toEqual(['Lead', 'Lead qualificado'])
      return new Response(JSON.stringify({ events_received: 2 }), { status: 200 })
    })
    const ok = await sendCrmEvents(lead, ['Lead', 'Lead qualificado'], {}, f as unknown as typeof fetch)
    expect(ok).toEqual({ ok: true, events: ['Lead', 'Lead qualificado'] })
    expect(String(f.mock.calls[0]![0])).toMatch(/\/123456789012345\/events$/)

    const bad = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Invalid OAuth access_token=tok_abc', code: 190 } }), { status: 400 }))
    const r = await sendCrmEvents(lead, ['Cliente'], {}, bad as unknown as typeof fetch)
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain('tok_abc')
  })
})

describe('Lead da LP junto com o pixel', () => {
  const base = { id: 'L1', name: 'Ana Souza', phone: '61999990000', city: 'Brasília', level: 'B' as const, score: 5, page: '/facetas', created_at: new Date().toISOString() }
  it('com eid vira evento de site com o MESMO id do pixel (a Meta conta uma vez)', async () => {
    const { buildEvent } = await import('../lib/leads/meta-crm')
    const e = buildEvent({ ...base, utm: { eid: 'abc12345-ef', cookies: 'sim' } }, 'Lead', new Date(), { userAgent: 'UA' }) as Record<string, unknown>
    expect(e.event_id).toBe('abc12345-ef')
    expect(e.action_source).toBe('website')
    expect(e.event_source_url).toBe('https://undercut-lp.vercel.app/facetas')
    const q = buildEvent({ ...base, utm: { eid: 'abc12345-ef' } }, 'Reunião marcada') as Record<string, unknown>
    expect(q.action_source).toBe('system_generated')
    expect(q.event_id).toBe('L1:Reunião marcada')
    const lq = buildEvent({ ...base, utm: { eid: 'abc12345-ef' } }, 'Lead qualificado') as Record<string, unknown>
    expect(lq.event_name).toBe('LeadQualificado')
    expect(lq.event_id).toBe('abc12345-ef:LeadQualificado')
    expect(lq.action_source).toBe('website')
  })
  it('leva a versão do teste A/B da LP (só A ou B)', async () => {
    const { buildEvent } = await import('../lib/leads/meta-crm')
    const { pickUtm } = await import('../lib/leads/ad-leads')
    const utm = pickUtm({ eid: 'abc12345-ef', versao: 'B' })
    expect(utm.versao).toBe('B')
    const e = buildEvent({ ...base, utm }, 'Lead') as { custom_data: Record<string, unknown> }
    expect(e.custom_data.versao).toBe('B')
    const x = buildEvent({ ...base, utm: { eid: 'abc12345-ef', versao: '<script>' } }, 'Lead') as { custom_data: Record<string, unknown> }
    expect(x.custom_data.versao).toBeUndefined()
  })
  it('sem eid (leads antigos) continua como evento do CRM', async () => {
    const { buildEvent } = await import('../lib/leads/meta-crm')
    const e = buildEvent({ ...base, utm: {} }, 'Lead') as Record<string, unknown>
    expect(e.action_source).toBe('system_generated')
    expect(e.event_id).toBe('L1:Lead')
  })
  it('quem recusou os cookies não vai para a Meta', async () => {
    const { refusedTracking } = await import('../lib/leads/meta-crm')
    expect(refusedTracking({ cookies: 'nao' })).toBe(true)
    expect(refusedTracking({ cookies: 'sim' })).toBe(false)
    expect(refusedTracking(null)).toBe(false)
  })
})
