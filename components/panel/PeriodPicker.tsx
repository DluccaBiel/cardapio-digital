'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { shiftDay } from '@/lib/client-panel/range'

/** Escolha de período do painel: o cliente muda a data e a página recarrega com os dados reais. */
export function PeriodPicker({ since, until, today }: { since: string; until: string; today: string }) {
  const router = useRouter()
  const [de, setDe] = useState(since)
  const [ate, setAte] = useState(until)
  const [busy, start] = useTransition()
  const yesterday = shiftDay(today, -1)
  const go = (a: string, b: string) => {
    setDe(a)
    setAte(b)
    start(() => router.push(`?de=${a}&ate=${b}`, { scroll: false }))
  }
  const presets: [string, string, string][] = [
    ['Hoje', today, today],
    ['Ontem', yesterday, yesterday],
    ['7 dias', shiftDay(today, -7), yesterday],
    ['30 dias', shiftDay(today, -30), yesterday],
    ['Este mês', `${today.slice(0, 8)}01`, today],
  ]
  const ok = Boolean(de && ate && de <= ate && ate <= today)
  const field = '!m-0 h-10 !w-auto min-w-0 flex-1 rounded-[6px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 text-[13px] text-[#ECE9E3] outline-none focus:border-[#D7141F] [color-scheme:dark] sm:flex-none'
  return (
    <div className="flex flex-col gap-3" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        {presets.map(([label, a, b]) => {
          const on = since === a && until === b
          return (
            <button key={label} type="button" aria-pressed={on} onClick={() => go(a, b)} className={`h-9 rounded-full border px-3.5 text-[12px] font-semibold ${on ? 'border-[#D7141F] bg-[#D7141F]/15 text-white' : 'border-[#2A2A2E] bg-[#111113] text-[#AFAAA3] hover:text-white'}`}>
              {label}
            </button>
          )
        })}
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) go(de, ate)
        }}
      >
        <input type="date" aria-label="Data inicial" value={de} max={today} onChange={(e) => setDe(e.target.value)} className={field} />
        <span className="text-[12px] text-[#8E8A86]">até</span>
        <input type="date" aria-label="Data final" value={ate} max={today} onChange={(e) => setAte(e.target.value)} className={field} />
        <button type="submit" disabled={!ok || busy} className="h-10 w-full rounded-[6px] border-0 bg-[#D7141F] px-5 text-[13px] font-bold text-white hover:bg-[#B5121B] disabled:opacity-50 sm:w-auto">
          {busy ? 'Buscando…' : 'Ver período'}
        </button>
      </form>
    </div>
  )
}
