/** Imagem do Pix (QR code, conta e valor) — SOMENTE servidor (next/og). */
import { ImageResponse } from 'next/og'
import QRCode from 'qrcode'

export async function pixCardPng(i: { accountName: string; accountId: string; amount: number; expiresAt: string | null; code: string; test?: boolean }): Promise<string> {
  const qr = await QRCode.toDataURL(i.code, { errorCorrectionLevel: 'M', margin: 2, width: 560 })
  const until = i.expiresAt ? new Date(i.expiresAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null
  const img = new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#FFFFFF', color: '#16181C' }}>
        <div style={{ display: 'flex', flexDirection: 'column', background: '#E9F3FE', padding: '34px 44px' }}>
          <div style={{ display: 'flex', fontSize: 34, fontWeight: 700 }}>{i.accountName.slice(0, 44)}</div>
          <div style={{ display: 'flex', fontSize: 28, marginTop: 6 }}>{i.accountId}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1 }}>
          <div style={{ display: 'flex', fontSize: 40, fontWeight: 700, color: '#32BCAD', marginBottom: 12 }}>{i.test ? 'TESTE - NÃO PAGAR' : 'pix'}</div>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={qr} width={560} height={560} />
          <div style={{ display: 'flex', fontSize: 56, fontWeight: 700, marginTop: 14 }}>{`R$ ${i.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', background: '#F3F4F6', padding: 24, fontSize: 24, color: '#5B6068' }}>{until ? `Este pagamento vence em ${until}` : 'Confira o valor antes de pagar'}</div>
      </div>
    ),
    { width: 900, height: 1050 },
  )
  const buf = Buffer.from(await img.arrayBuffer())
  if (!buf.length) throw new Error('Não consegui criar a imagem do QR code.')
  return buf.toString('base64')
}
