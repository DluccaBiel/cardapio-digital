'use client'

import { cn } from '@/components/hub/ui'

export type FundingValue = 'pix' | 'card'
const LABEL: Record<'pix' | 'card' | 'unknown', string> = { pix: 'Pix', card: 'Cartão', unknown: 'Não informado' }

/**
 * Forma de pagamento da conta: o que a Meta informa ou a correção manual.
 * "Automático" = volta a seguir a Meta (a sincronização nunca altera a correção).
 */
export function FundingPicker({
  meta,
  override,
  disabled,
  onChange,
  compact,
}: {
  meta: 'pix' | 'card' | 'unknown'
  override: FundingValue | null
  disabled?: boolean
  onChange: (value: FundingValue | null) => void
  compact?: boolean
}) {
  const effective = override ?? meta
  return (
    <div className="min-w-0">
      <select
        aria-label="Forma de pagamento da conta"
        value={override ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === 'pix' || e.target.value === 'card' ? e.target.value : null)}
        className={cn(
          'max-w-full cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold outline-none transition focus:border-[#D7141F] disabled:cursor-not-allowed disabled:opacity-70',
          effective === 'pix' ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]' : effective === 'card' ? 'border-[#60A5FA]/40 bg-[#60A5FA]/10 text-[#93C5FD]' : 'border-[#2A2A2E] bg-[#0D0D0E] text-[#ADA8A1]',
        )}
      >
        <option value="">{`Automático · ${LABEL[meta]}`}</option>
        <option value="pix">Pix (corrigido)</option>
        <option value="card">Cartão (corrigido)</option>
      </select>
      {!compact && (
        <p className="mt-1 truncate text-[10px] text-[#85817C]">{override ? `Meta informa: ${LABEL[meta]}` : 'Como a Meta informa'}</p>
      )}
    </div>
  )
}
