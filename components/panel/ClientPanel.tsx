import type { PanelData } from '@/lib/client-panel/data'
import type { PanelRange } from '@/lib/client-panel/range'
import { KIND_LABEL, nodeResult } from '@/lib/reports/campaign-results'
import { PeriodPicker } from './PeriodPicker'

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const int = (n: number) => Math.round(n).toLocaleString('pt-BR')
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`
const dmy = (d: string) => `${dm(d)}/${d.slice(0, 4)}`
const card = 'rounded-[10px] border border-[#222225] bg-[#111113]'
const TONE = {
  urgent: { label: 'Fazer agora', cls: 'bg-[#D7141F]/15 text-[#FF8A90]', bar: '#D7141F' },
  improve: { label: 'Melhorar', cls: 'bg-[#FBBF24]/12 text-[#FCD34D]', bar: '#FBBF24' },
  grow: { label: 'Crescer', cls: 'bg-[#34D399]/12 text-[#6EE7B7]', bar: '#34D399' },
}

function Delta({ cur, prev, lowerIsBetter, neutral }: { cur: number; prev: number; lowerIsBetter?: boolean; neutral?: boolean }) {
  if (!(prev > 0)) return <span className="text-[11px] text-[#6E6A66]">sem comparação</span>
  const pct = Math.round((cur / prev - 1) * 100)
  const good = neutral || pct === 0 ? null : lowerIsBetter ? pct < 0 : pct > 0
  return <span className={`text-[11px] font-semibold ${good === null ? 'text-[#8E8A86]' : good ? 'text-[#34D399]' : 'text-[#FF8A90]'}`}>{pct > 0 ? '▲' : pct < 0 ? '▼' : '='} {Math.abs(pct)}% vs. anterior</span>
}

function Chart({ days }: { days: PanelData['days'] }) {
  const W = 1000
  const H = 220
  const max = Math.max(1, ...days.map((d) => d.spend))
  const step = W / days.length
  const bar = Math.max(1, Math.min(36, step * 0.64))
  const ticks = Array.from(new Set([0, Math.floor((days.length - 1) / 2), days.length - 1]))
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[200px] w-full" preserveAspectRatio="none" role="img" aria-label="Investimento por dia">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={H - H * f + 2} y2={H - H * f + 2} stroke="#1F1F22" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        {days.map((d, i) => {
          const h = (d.spend / max) * (H - 10)
          return (
            <rect key={d.date} x={i * step + (step - bar) / 2} y={H - h} width={bar} height={h} fill="#D7141F" rx="2">
              <title>{`${dmy(d.date)}: ${brl(d.spend)} · ${int(d.clicks)} cliques`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="mt-2 flex justify-between font-mono text-[10px] text-[#8E8A86]">
        {ticks.map((i) => (
          <span key={i}>{dm(days[i]!.date)}</span>
        ))}
      </div>
      <figcaption className="mt-1 text-[11px] text-[#8E8A86]">Dia de maior investimento: {brl(max === 1 && !days.some((d) => d.spend >= 1) ? Math.max(0, ...days.map((d) => d.spend)) : max)}</figcaption>
    </figure>
  )
}

const H2 = ({ children, sub }: { children: string; sub?: string }) => (
  <div className="mb-3">
    <h2 className="uc-title text-[22px] leading-none text-[#F7F5F1]">{children}</h2>
    {sub && <p className="mt-1 text-[12px] text-[#8E8A86]">{sub}</p>}
  </div>
)

export function ClientPanel({ name, range, today, data }: { name: string; range: PanelRange; today: string; data: PanelData | null }) {
  const m = data?.current
  const p = data?.previous
  return (
    <main className="min-h-screen bg-[#080809] text-[#ECE9E3]">
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-16 pt-6 sm:px-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/undercut-mark.svg" alt="Undercut" width={40} height={40} />
        <header className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#8E8A86]">Painel de resultados</p>
            <h1 className="uc-title mt-1 break-words text-[34px] leading-none text-[#F7F5F1] md:text-[46px]">{name}</h1>
            <p className="mt-2 text-[12px] text-[#8E8A86]">
              {dmy(range.since)} a {dmy(range.until)} · comparado com {dm(range.prevSince)} a {dm(range.prevUntil)}
            </p>
          </div>
          <PeriodPicker key={`${range.since}|${range.until}`} since={range.since} until={range.until} today={today} />
        </header>

        {range.invalid && <p role="alert" className="mt-4 rounded-[8px] border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-3 text-[13px] text-[#FCD34D]">Esse período não é válido. Mostrando os últimos 7 dias.</p>}

        {!data || !m || !p ? (
          <section className={`${card} mt-6 p-8 text-center`}>
            <h2 className="text-[18px] font-bold">Não consegui buscar os dados agora</h2>
            <p className="mt-2 text-[13px] text-[#8E8A86]">Tente de novo em alguns minutos. Se continuar, fale com a sua assessoria.</p>
          </section>
        ) : (
          <>
            {data.partial && <p className="mt-4 rounded-[8px] border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-3 text-[13px] text-[#FCD34D]">Uma das contas de anúncio não respondeu. Os números abaixo podem estar incompletos.</p>}

            <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Números do período">
              {[
                { label: 'Investimento', value: brl(m.spend), d: <Delta cur={m.spend} prev={p.spend} neutral /> },
                ...(m.revenue > 0 || p.revenue > 0
                  ? [
                      { label: 'Faturamento', value: brl(m.revenue), d: <Delta cur={m.revenue} prev={p.revenue} /> },
                      { label: 'Compras', value: int(m.purchases), d: <Delta cur={m.purchases} prev={p.purchases} /> },
                    ]
                  : []),
                { label: 'Pessoas alcançadas', value: int(m.reach), d: <Delta cur={m.reach} prev={p.reach} /> },
                { label: 'Cliques no link', value: int(m.linkClicks), d: <Delta cur={m.linkClicks} prev={p.linkClicks} /> },
                { label: 'Custo por clique', value: m.linkClicks ? brl(m.cpc) : '—', d: m.linkClicks ? <Delta cur={m.cpc} prev={p.cpc} lowerIsBetter /> : null },
                { label: 'Taxa de cliques', value: `${m.ctr.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`, d: <Delta cur={m.ctr} prev={p.ctr} /> },
                { label: 'Engajamentos', value: int(m.engagements), d: <Delta cur={m.engagements} prev={p.engagements} /> },
                ...(m.revenue > 0 || p.revenue > 0 ? [] : [{ label: 'Impressões', value: int(m.impressions), d: <Delta cur={m.impressions} prev={p.impressions} /> }]),
              ].map((k) => (
                <div key={k.label} className={`${card} min-w-0 p-4`}>
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E8A86]">{k.label}</p>
                  <p className="font-display mt-2 truncate text-[24px] leading-none text-[#F7F5F1] sm:text-[30px]">{k.value}</p>
                  <div className="mt-2">{k.d}</div>
                </div>
              ))}
            </section>

            <section className="mt-9">
              <H2 sub="Sugestões criadas a partir dos números deste período.">Próximos passos</H2>
              <ol className="grid list-none gap-3 p-0 md:grid-cols-2">
                {data.steps.map((s, i) => (
                  <li key={i} className={`${card} p-4`} style={{ borderLeft: `4px solid ${TONE[s.tone].bar}` }}>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] ${TONE[s.tone].cls}`}>{TONE[s.tone].label}</span>
                    <p className="mt-2 break-words text-[15px] font-bold text-[#F7F5F1]">{s.title}</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#AFAAA3]">{s.why}</p>
                  </li>
                ))}
              </ol>
            </section>

            {data.kinds.length > 0 && (
              <section className="mt-9">
                <H2>Resultados por objetivo</H2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {data.kinds.map((k) => (
                    <div key={k.kind} className={`${card} p-4`}>
                      <p className="text-[13px] font-bold">{KIND_LABEL[k.kind].emoji} {KIND_LABEL[k.kind].title}</p>
                      <p className="mt-2 text-[22px] font-bold tabular-nums">{int(k.result)} <span className="text-[12px] font-normal text-[#8E8A86]">{KIND_LABEL[k.kind].result.toLowerCase()}</span></p>
                      <p className="mt-1 text-[12px] text-[#AFAAA3]">{KIND_LABEL[k.kind].cost}: {k.cost == null ? '—' : brl(k.cost)} · investido {brl(k.spend)}</p>
                      {k.kind === 'sales' && k.revenue > 0 && k.spend > 0 && <p className="mt-1 text-[12px] font-semibold text-[#34D399]">Retorno: {(k.revenue / k.spend).toFixed(2).replace('.', ',')}x · ticket médio {k.result ? brl(k.revenue / k.result) : '—'}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="mt-9">
              <H2>Investimento por dia</H2>
              <div className={`${card} p-4`}>
                <Chart days={data.days} />
              </div>
            </section>

            <section className="mt-9">
              <H2 sub="Os anúncios que mais trouxeram resultado dentro do próprio objetivo.">Melhores criativos</H2>
              {data.ads.length === 0 ? (
                <p className={`${card} p-5 text-[13px] text-[#8E8A86]`}>Nenhum anúncio teve investimento neste período.</p>
              ) : (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {data.ads.map((a, i) => (
                    <article key={a.id} className={`${card} overflow-hidden`}>
                      <div className="relative aspect-square bg-[#0B0B0C]">
                        {a.thumbnail ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={a.thumbnail} alt={a.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full items-center justify-center text-[12px] text-[#6E6A66]">Sem imagem</span>
                        )}
                        <span className="absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 font-mono text-[11px] font-bold text-white">#{i + 1}</span>
                      </div>
                      <div className="p-3">
                        <p className="truncate text-[12px] font-bold" title={a.name}>{a.name}</p>
                        <p className="mt-1 text-[17px] font-bold tabular-nums">{int(a.result)}</p>
                        <p className="text-[11px] text-[#8E8A86]">{KIND_LABEL[a.kind].result.toLowerCase()}</p>
                        <p className="mt-1 text-[11px] text-[#AFAAA3]">{a.cost == null ? `investido ${brl(a.metrics.spend)}` : `${brl(a.cost)} ${a.kind === 'awareness' ? 'por mil pessoas' : 'cada'}`}</p>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {data.campaigns.length > 0 && (
              <section className="mt-9">
                <H2>Campanhas</H2>
                <div className={`${card} overflow-x-auto`}>
                  <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[#222225] font-mono text-[10px] uppercase tracking-[0.08em] text-[#8E8A86]">
                        {['Campanha', 'Objetivo', 'Investido', 'Resultado', 'Custo', 'Cliques', 'Retorno'].map((h, i) => (
                          <th key={h} className={`px-4 py-3 font-bold ${i > 1 ? 'text-right' : ''}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.campaigns.map((c) => {
                        const r = nodeResult(c.kind, c.metrics)
                        return (
                          <tr key={c.id} className="border-b border-[#1A1A1D] last:border-0">
                            <td className="max-w-[280px] px-4 py-3">
                              <span className="block truncate font-semibold" title={c.name}>{c.name}</span>
                              <span className={`text-[11px] ${c.active ? 'text-[#34D399]' : 'text-[#8E8A86]'}`}>{c.active ? 'Ativa' : 'Pausada ou encerrada'}</span>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#AFAAA3]">{KIND_LABEL[c.kind].title}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{brl(c.metrics.spend)}</td>
                            <td className="px-4 py-3 text-right font-bold tabular-nums">{int(r.result)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{r.cost == null ? '—' : brl(r.cost)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{int(c.metrics.linkClicks)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{c.kind === 'sales' && c.metrics.revenue > 0 ? `${c.metrics.roas.toFixed(2).replace('.', ',')}x` : '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            <p className="mt-8 text-[11px] text-[#6E6A66]">
              Dados da Meta atualizados em {new Date(data.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}. Renovam a cada 10 minutos. A Meta pode ajustar números dos últimos dias.
            </p>
          </>
        )}
      </div>
    </main>
  )
}
