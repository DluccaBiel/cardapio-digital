import { describe, expect, it, vi } from 'vitest'

// O ciclo da tela aberta tem só 25 s: o agendamento vencido precisa rodar mesmo assim (bug de 29/11/2026).
const runSchedule = vi.fn(async () => ({ action: 'queued' as const, queued: 1, errors: [], next_run_at: null }))
vi.mock('../lib/reports/run-schedule', () => ({ runSchedule }))
vi.mock('../lib/reports/card', () => ({ renderReportCard: vi.fn() }))

function fakeDb(due: { id: string }[]) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    lte: () => chain,
    limit: async () => ({ data: due, error: null }),
  }
  return { from: () => chain } as any
}

describe('ciclo de envio (whatsappTick)', () => {
  it('roda o agendamento vencido mesmo com prazo curto (tela aberta, 25 s)', async () => {
    delete process.env.EVOLUTION_API_URL
    const { whatsappTick } = await import('../lib/whatsapp/dispatch')
    const out = await whatsappTick(fakeDb([{ id: 's1' }]), 'ws1', Date.now() + 25_000)
    expect(runSchedule).toHaveBeenCalledTimes(1)
    expect(out.schedules).toBe(1)
  })

  it('com prazo já estourado, ainda roda o primeiro e deixa os outros para o próximo ciclo', async () => {
    runSchedule.mockClear()
    const { whatsappTick } = await import('../lib/whatsapp/dispatch')
    const out = await whatsappTick(fakeDb([{ id: 'a' }, { id: 'b' }, { id: 'c' }]), 'ws1', Date.now() - 1)
    expect(runSchedule).toHaveBeenCalledTimes(1)
    expect(out.schedules).toBe(1)
  })
})
