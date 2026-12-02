'use client'

import { useEffect, useState } from 'react'
import { getPanelLinkAction, revokePanelLinkAction } from '@/app/a/[ws]/clientes/[id]/panel-actions'
import { Modal } from '@/components/hub/ui'

export function PanelLinkModal({ ws, clientId, name, onClose, flash }: { ws: string; clientId: string; name: string; onClose: () => void; flash: (m: string) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    let alive = true
    getPanelLinkAction(ws, clientId).then((r) => {
      if (!alive) return
      if (r.ok) setUrl(r.url)
      else setError(r.error)
    })
    return () => {
      alive = false
    }
  }, [ws, clientId])

  const btn = 'h-10 rounded-[8px] px-4 text-[12px] font-bold'
  return (
    <Modal title={`Link do painel · ${name}`} description="Quem tem este link vê os resultados deste cliente e escolhe a data. Não precisa de senha." onClose={onClose}>
      {error && <p role="alert" className="text-[13px] text-[#FFB199]">{error}</p>}
      {!error && !url && <p className="text-[13px] text-[#8E8A86]">Preparando o link…</p>}
      {url && (
        <div className="space-y-3">
          <input readOnly value={url} aria-label="Link do painel" onFocus={(e) => e.target.select()} className="h-10 w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 font-mono text-[11px] text-[#ECE9E3]" />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${btn} bg-[#D7141F] text-white hover:bg-[#B5121B]`} onClick={() => navigator.clipboard.writeText(url).then(() => flash('Link copiado.'), () => flash('Não consegui copiar. Selecione o link e copie.'))}>
              Copiar link
            </button>
            <a href={url} target="_blank" rel="noopener noreferrer" className={`${btn} inline-flex items-center border border-[#2A2A2E] text-[#ECE9E3] no-underline hover:border-[#D7141F] hover:no-underline`}>
              Abrir
            </a>
            <button
              type="button"
              className={`${btn} text-[#FF8A90] hover:bg-white/[0.04]`}
              onClick={async () => {
                if (!confirming) return setConfirming(true)
                const r = await revokePanelLinkAction(ws, clientId)
                flash(r.ok ? 'Link cancelado. Ele não abre mais.' : r.error)
                if (r.ok) onClose()
              }}
            >
              {confirming ? 'Confirmar: cancelar link' : 'Cancelar link'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
