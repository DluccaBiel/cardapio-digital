'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { cn, Modal } from '@/components/hub/ui'
import { formatBRL, pl } from '@/lib/format'
import { createClient } from '@/lib/supabase'
import { adsManagerUrl, CTA_OPTIONS, DEST_LABEL, KIND_LABEL, PRESETS, type Kind, type Structure } from '@/lib/campaigns/build'
import type { Assets, IgMedia } from '@/lib/campaigns/meta'
import { activateAction, assetsAction, citiesAction, deleteTemplateAction, igMediaAction, importTemplateAction, launchAction, uploadUrlAction } from '@/app/a/[ws]/onboard/actions'

export type OnboardAccount = { id: string; externalId: string; name: string; clientName: string | null; watched: boolean }
export type OnboardTemplate = { id: string; name: string; kind: Kind; structure: Structure; source: { campaign_name?: string; account?: string } | null; created_at: string }
export type OnboardLaunch = { id: string; ad_account_id: string; name: string; kind: Kind; status: 'criando' | 'pausada' | 'ativa' | 'falhou'; daily_budget: number; meta_campaign_id: string | null; meta_ad_ids: string[]; error: string | null; created_at: string; activated_at: string | null }

type Upload = { key: string; label: string; type: 'image' | 'video'; path: string | null; preview: string | null; error: string | null }

const box = 'rounded-[12px] border border-[#222225] bg-[linear-gradient(180deg,#131316_0%,#0F0F11_100%)]'
const input = 'h-10 w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] px-2.5 text-[14px] text-[#ECE9E3] outline-none focus:border-[#D7141F] disabled:opacity-50 md:h-9 md:text-[13px]'
const ghost = 'h-10 rounded-[8px] border border-[#2A2A2E] bg-transparent px-3 text-[12px] font-semibold text-[#ECE9E3] hover:border-[#D7141F] disabled:opacity-40 md:h-9'
const primary = 'h-11 rounded-[8px] border-0 bg-[#D7141F] px-4 text-[13px] font-bold text-white shadow-[0_0_18px_-6px_#D7141F] hover:bg-[#B5121B] disabled:opacity-40 disabled:shadow-none md:h-10'
const mono = 'font-mono text-[10px] uppercase tracking-[0.12em]'
const label = 'mb-1 block text-[12px] font-semibold text-[#AFAAA3]'
const chip = (on: boolean) => cn('min-h-[40px] rounded-[10px] border px-3 py-2 text-left text-[13px] transition', on ? 'border-[#D7141F] bg-[#D7141F]/12 text-[#F7F5F1]' : 'border-[#2A2A2E] text-[#AFAAA3] hover:border-[#3A3A3F]')

const ddmm = (d = new Date()) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })
const money = (v: string) => Number(v.replace(/\./g, '').replace(',', '.')) || 0

export function OnboardScreen({ ws, accounts, templates, launches, missingScope, dbReady }: { ws: string; accounts: OnboardAccount[]; templates: OnboardTemplate[]; launches: OnboardLaunch[]; missingScope: boolean; dbReady: boolean }) {
  const router = useRouter()
  const [accountId, setAccountId] = useState('')
  const [assets, setAssets] = useState<Assets | null>(null)
  const [loading, setLoading] = useState(false)
  const [kind, setKind] = useState<Kind>('trafego')
  const [templateId, setTemplateId] = useState('preset:trafego-site')
  const [pageId, setPageId] = useState('')
  const [pixelId, setPixelId] = useState('')
  const [link, setLink] = useState('https://')
  const [geoKind, setGeoKind] = useState<'modelo' | 'brasil' | 'cidade'>('modelo')
  const [city, setCity] = useState<{ key: string; name: string } | null>(null)
  const [cityQ, setCityQ] = useState('')
  const [cities, setCities] = useState<{ key: string; name: string; region: string }[]>([])
  const [radius, setRadius] = useState(15)
  const [ageMin, setAgeMin] = useState(18)
  const [ageMax, setAgeMax] = useState(65)
  const [tab, setTab] = useState<'instagram' | 'arquivo'>('instagram')
  const [igMedia, setIgMedia] = useState<IgMedia[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [uploads, setUploads] = useState<Upload[]>([])
  const [message, setMessage] = useState('')
  const [headline, setHeadline] = useState('')
  const [cta, setCta] = useState('LEARN_MORE')
  const [budget, setBudget] = useState('30,00')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ url: string } | null>(null)
  const [importing, setImporting] = useState(false)
  const [confirm, setConfirm] = useState<OnboardLaunch | null>(null)

  const acc = accounts.find((a) => a.id === accountId) ?? null
  const options = useMemo(
    () => [
      ...PRESETS.filter((p) => p.kind === kind).map((p) => ({ id: p.id, name: p.name, hint: p.hint, structure: p.structure, mine: false })),
      ...templates.filter((t) => t.kind === kind).map((t) => ({ id: t.id, name: t.name, hint: `Copiado de "${t.source?.campaign_name ?? 'campanha'}" · ${DEST_LABEL[t.structure.destination]}`, structure: t.structure, mine: true })),
    ],
    [kind, templates],
  )
  const tpl = options.find((o) => o.id === templateId) ?? options[0]
  const st = tpl?.structure
  const page = assets?.pages.find((p) => p.id === pageId) ?? null

  // Conta escolhida: lê páginas, pixels e campanhas dela na Meta.
  useEffect(() => {
    setAssets(null)
    setIgMedia(null)
    setPicked([])
    if (!accountId) return
    let alive = true
    setLoading(true)
    setError(null)
    assetsAction(ws, accountId).then((r) => {
      if (!alive) return
      setLoading(false)
      if (!r.ok) return setError(r.error)
      setAssets(r.assets)
      setPageId(r.assets.pages[0]?.id ?? '')
      setPixelId(r.assets.pixels[0]?.id ?? '')
    })
    return () => {
      alive = false
    }
  }, [accountId, ws])

  // Modelo escolhido: traz textos, chamada e idade dele.
  useEffect(() => {
    if (!st) return
    setMessage(st.message)
    setHeadline(st.headline)
    setCta(st.cta === 'WHATSAPP_MESSAGE' ? 'LEARN_MORE' : st.cta)
    setAgeMin(Number(st.targeting.age_min ?? 18))
    setAgeMax(Number(st.targeting.age_max ?? 65))
  }, [st])

  useEffect(() => {
    if (acc) setName(`${acc.clientName ?? acc.name} · ${KIND_LABEL[kind]} · ${ddmm()}`)
  }, [acc, kind])

  useEffect(() => {
    if (!options.some((o) => o.id === templateId)) setTemplateId(options[0]?.id ?? '')
  }, [options, templateId])

  // Busca de cidade (espera parar de digitar).
  useEffect(() => {
    if (geoKind !== 'cidade' || !accountId || cityQ.trim().length < 2 || city?.name === cityQ) return setCities([])
    const t = setTimeout(() => citiesAction(ws, accountId, cityQ).then((r) => r.ok && setCities(r.cities)), 400)
    return () => clearTimeout(t)
  }, [cityQ, geoKind, accountId, ws, city])

  async function loadPosts() {
    if (!page?.igId) return
    setError(null)
    const r = await igMediaAction(ws, accountId, page.igId)
    if (!r.ok) return setError(r.error)
    setIgMedia(r.media)
  }

  async function addFiles(files: FileList | null) {
    if (!files) return
    const sb = createClient()
    for (const f of Array.from(files).slice(0, 10 - uploads.length)) {
      const key = `${f.name}-${f.size}-${Math.random()}`
      const type = f.type.startsWith('video/') ? 'video' : 'image'
      setUploads((u) => [...u, { key, label: f.name, type, path: null, preview: type === 'image' ? URL.createObjectURL(f) : null, error: null }])
      const r = await uploadUrlAction(ws, { mime: f.type, size: f.size })
      const fail = (e: string) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: e } : x)))
      if (!r.ok) {
        fail(r.error)
        continue
      }
      const up = await sb.storage.from('campaign-media').uploadToSignedUrl(r.path, r.token, f, { contentType: f.type })
      if (up.error) fail('Falhou o envio. Tente de novo.')
      else setUploads((u) => u.map((x) => (x.key === key ? { ...x, path: r.path } : x)))
    }
  }

  const media = [
    ...picked.map((id) => ({ type: 'instagram' as const, mediaId: id, label: igMedia?.find((m) => m.id === id)?.caption.slice(0, 60) || `Post ${id}` })),
    ...uploads.filter((u) => u.path).map((u) => ({ type: u.type, path: u.path!, label: u.label.slice(0, 140) })),
  ]
  const sending = uploads.some((u) => !u.path && !u.error)
  const geo = geoKind === 'brasil' ? { kind: 'brasil' as const } : geoKind === 'cidade' && city ? { kind: 'cidade' as const, key: city.key, radiusKm: radius } : null

  async function launch() {
    if (!st || !acc) return
    setBusy(true)
    setError(null)
    setDone(null)
    const r = await launchAction(ws, {
      accountId,
      templateId: tpl.id,
      launch: { name, dailyBudget: money(budget), pageId, igUserId: page?.igId ?? null, pixelId: st.objective === 'OUTCOME_SALES' ? pixelId || null : null, link: st.destination === 'site' ? link.trim() : null, message, headline, cta, geo: geoKind === 'cidade' && !city ? null : geo, ageMin, ageMax },
      media,
    })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setDone({ url: adsManagerUrl(r.account, r.campaignId) })
    setPicked([])
    setUploads([])
    router.refresh()
  }

  const accName = (id: string) => {
    const a = accounts.find((x) => x.id === id)
    return a ? a.clientName ?? a.name : 'Conta removida'
  }

  return (
    <div className="mx-auto w-full max-w-[1500px] px-3 pb-16 pt-5 sm:px-6 md:px-[30px] md:pt-6">
      <p className={cn(mono, 'text-[#D7141F]')}>Onboard de campanhas</p>
      <h1 className="uc-title text-[28px] text-[#F7F5F1] md:text-[40px]">Onboard</h1>
      <p className="mt-1 max-w-[720px] text-[13px] text-[#8E8A86]">
        Suba a campanha do cliente novo em minutos, no padrão que já funciona: escolha o tipo, o modelo (boas práticas ou copiado de uma campanha sua), os criativos e o orçamento. <b className="text-[#ECE9E3]">Tudo nasce pausado</b> — você confere no Gerenciador e ativa quando quiser.
      </p>

      {!dbReady && <Alert>Falta atualizar o banco para usar o Onboard (migration de campanhas).</Alert>}
      {missingScope && (
        <Alert>
          Para criar anúncios, reconecte o Facebook em <a className="underline" href={`/a/${ws}/configuracoes`}>Configurações → Integrações</a> aceitando <b>Gerenciar anúncios</b>, as páginas e o Instagram dos clientes.
        </Alert>
      )}

      <section className={cn(box, 'mt-5 p-4 md:p-5')}>
        <Step n={1} title="Cliente">
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Conta de anúncio">
            <option value="">Escolha a conta de anúncio…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.clientName ? `${a.clientName} — ` : ''}
                {a.name} · {a.externalId}
              </option>
            ))}
          </select>
          {loading && <p className="mt-2 text-[12px] text-[#8E8A86]">Lendo páginas, pixels e campanhas da conta…</p>}
        </Step>

        <Step n={2} title="Tipo e modelo">
          <div className="grid grid-cols-3 gap-2">
            {(['trafego', 'vendas', 'engajamento'] as Kind[]).map((k) => (
              <button key={k} type="button" className={chip(kind === k)} onClick={() => setKind(k)}>
                <b>{KIND_LABEL[k]}</b>
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {options.map((o) => (
              <button key={o.id} type="button" className={chip(tpl?.id === o.id)} onClick={() => setTemplateId(o.id)}>
                <span className="flex items-center gap-2">
                  <b>{o.name}</b>
                  <span className={cn(mono, o.mine ? 'text-[#FCD34D]' : 'text-[#6F6B66]')}>{o.mine ? 'seu modelo' : 'boas práticas'}</span>
                </span>
                <span className="mt-0.5 block text-[12px] text-[#8E8A86]">{o.hint}</span>
              </button>
            ))}
          </div>
          <button type="button" className={cn(ghost, 'mt-3')} disabled={!assets} onClick={() => setImporting(true)}>
            Copiar a estrutura de uma campanha desta conta
          </button>
        </Step>

        <Step n={3} title="Página e público">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <span className={label}>Página do Facebook</span>
              <select className={input} value={pageId} onChange={(e) => { setPageId(e.target.value); setIgMedia(null); setPicked([]) }} disabled={!assets}>
                {!assets?.pages.length && <option value="">Nenhuma página liberada para esta conta</option>}
                {assets?.pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.igUsername ? ` · @${p.igUsername}` : ' · sem Instagram'}
                  </option>
                ))}
              </select>
            </div>
            {st?.objective === 'OUTCOME_SALES' && (
              <div>
                <span className={label}>Pixel (compras)</span>
                <select className={input} value={pixelId} onChange={(e) => setPixelId(e.target.value)} disabled={!assets}>
                  {!assets?.pixels.length && <option value="">Nenhum pixel nesta conta</option>}
                  {assets?.pixels.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            {st?.destination === 'site' && (
              <div>
                <span className={label}>Link do site</span>
                <input className={input} value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" />
              </div>
            )}
            <div>
              <span className={label}>Idade</span>
              <div className="flex items-center gap-2">
                <input type="number" min={13} max={65} className={cn(input, 'w-20')} value={ageMin} onChange={(e) => setAgeMin(Number(e.target.value))} aria-label="Idade mínima" />
                <span className="text-[#6F6B66]">até</span>
                <input type="number" min={13} max={65} className={cn(input, 'w-20')} value={ageMax} onChange={(e) => setAgeMax(Number(e.target.value))} aria-label="Idade máxima" />
              </div>
            </div>
          </div>
          <span className={cn(label, 'mt-3')}>Onde mostrar</span>
          <div className="flex flex-wrap gap-2">
            {([['modelo', 'Como no modelo'], ['brasil', 'Brasil inteiro'], ['cidade', 'Cidade + raio']] as const).map(([k, t]) => (
              <button key={k} type="button" className={chip(geoKind === k)} onClick={() => setGeoKind(k)}>{t}</button>
            ))}
          </div>
          {geoKind === 'cidade' && (
            <div className="mt-2 grid gap-2 md:grid-cols-[1fr_160px]">
              <div className="relative">
                <input className={input} placeholder="Digite a cidade…" value={cityQ} onChange={(e) => { setCityQ(e.target.value); setCity(null) }} disabled={!accountId} />
                {cities.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full list-none overflow-hidden rounded-[8px] border border-[#2A2A2E] bg-[#0E0E10] p-0">
                    {cities.map((c) => (
                      <li key={c.key}>
                        <button type="button" className="w-full px-3 py-2 text-left text-[13px] text-[#ECE9E3] hover:bg-white/[0.05]" onClick={() => { setCity({ key: c.key, name: `${c.name} (${c.region})` }); setCityQ(`${c.name} (${c.region})`); setCities([]) }}>
                          {c.name} <span className="text-[#6F6B66]">· {c.region}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <label className="flex items-center gap-2 text-[12px] text-[#AFAAA3]">
                Raio
                <input type="number" min={17} max={80} className={cn(input, 'w-20')} value={radius} onChange={(e) => setRadius(Number(e.target.value))} /> km
              </label>
            </div>
          )}
        </Step>

        <Step n={4} title="Criativos">
          <div className="flex gap-2">
            <button type="button" className={chip(tab === 'instagram')} onClick={() => setTab('instagram')}>Posts do Instagram</button>
            <button type="button" className={chip(tab === 'arquivo')} onClick={() => setTab('arquivo')}>Enviar imagem ou vídeo</button>
          </div>
          {tab === 'instagram' ? (
            <div className="mt-3">
              {!page ? (
                <p className="text-[12px] text-[#8E8A86]">Escolha a conta e a página primeiro.</p>
              ) : !page.igId ? (
                <p className="text-[12px] text-[#8E8A86]">Esta página não tem Instagram profissional ligado. Envie imagem ou vídeo.</p>
              ) : !igMedia ? (
                <button type="button" className={ghost} onClick={loadPosts}>Ver posts de @{page.igUsername}</button>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                  {igMedia.map((m) => {
                    const on = picked.includes(m.id)
                    return (
                      <button key={m.id} type="button" title={m.caption} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== m.id) : [...picked, m.id].slice(0, 10))} className={cn('relative aspect-square overflow-hidden rounded-[8px] border-2', on ? 'border-[#D7141F]' : 'border-transparent')}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {m.thumb ? <img src={m.thumb} alt={m.caption || 'Post'} className="h-full w-full object-cover" /> : <span className="text-[11px] text-[#8E8A86]">{m.type}</span>}
                        {m.type === 'VIDEO' && <span className={cn(mono, 'absolute left-1 top-1 rounded bg-black/70 px-1 text-white')}>vídeo</span>}
                        {on && <span className="absolute right-1 top-1 rounded-full bg-[#D7141F] px-1.5 text-[11px] font-bold text-white">✓</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3">
              <label className={cn(ghost, 'inline-flex cursor-pointer items-center')}>
                Escolher arquivos (JPG, PNG, WEBP, MP4, MOV)
                <input type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = '' }} />
              </label>
              <p className="mt-1 text-[11px] text-[#6F6B66]">Boas práticas: 1080×1350 (feed 4:5) e 1080×1920 (stories/reels 9:16); vídeo até 50 MB.</p>
              {uploads.length > 0 && (
                <ul className="mt-2 grid list-none gap-2 p-0 sm:grid-cols-2 md:grid-cols-4">
                  {uploads.map((u) => (
                    <li key={u.key} className="flex items-center gap-2 rounded-[8px] border border-[#2A2A2E] p-2 text-[12px]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {u.preview ? <img src={u.preview} alt="" className="h-10 w-10 rounded object-cover" /> : <span className={cn(mono, 'flex h-10 w-10 items-center justify-center rounded bg-white/5 text-[#AFAAA3]')}>{u.type === 'video' ? 'mp4' : 'img'}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[#ECE9E3]">{u.label}</span>
                        <span className={u.error ? 'text-[#FF8A90]' : u.path ? 'text-[#34D399]' : 'text-[#8E8A86]'}>{u.error ?? (u.path ? 'pronto' : 'enviando…')}</span>
                      </span>
                      <button type="button" aria-label={`Tirar ${u.label}`} className="text-[#86827D] hover:text-white" onClick={() => setUploads(uploads.filter((x) => x.key !== u.key))}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <span className={label}>Texto principal {picked.length > 0 && '(posts do Instagram usam a legenda do próprio post)'}</span>
              <textarea className={cn(input, 'h-20 py-2')} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} />
            </div>
            {st?.destination !== 'post' && (
              <div>
                <span className={label}>Título</span>
                <input className={input} value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={200} />
              </div>
            )}
            {st?.destination === 'site' && (
              <div>
                <span className={label}>Botão</span>
                <select className={input} value={cta} onChange={(e) => setCta(e.target.value)}>
                  {CTA_OPTIONS.filter(([k]) => k !== 'WHATSAPP_MESSAGE').map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              </div>
            )}
          </div>
        </Step>

        <Step n={5} title="Orçamento e nome" last>
          <div className="grid gap-3 md:grid-cols-[180px_1fr]">
            <div>
              <span className={label}>Por dia (R$)</span>
              <input className={input} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
            </div>
            <div>
              <span className={label}>Nome da campanha</span>
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
            </div>
          </div>
          {st && acc && (
            <p className="mt-3 text-[12px] text-[#8E8A86]">
              {KIND_LABEL[kind]} · {DEST_LABEL[st.destination]} · {media.length} {pl(media.length, 'criativo')} · {formatBRL(money(budget))}/dia em <b className="text-[#ECE9E3]">{acc.clientName ?? acc.name}</b>. Será criada <b className="text-[#ECE9E3]">pausada</b>.
            </p>
          )}
          {error && <p role="alert" className="mt-3 rounded-[8px] border border-[#D7141F]/50 bg-[#D7141F]/10 p-2.5 text-[12px] text-[#FFB199]">{error}</p>}
          {done && (
            <p className="mt-3 rounded-[8px] border border-[#34D399]/40 bg-[#34D399]/10 p-2.5 text-[12px] text-[#A7F3D0]">
              Campanha criada e pausada. <a className="underline" href={done.url} target="_blank" rel="noreferrer">Conferir no Gerenciador de Anúncios</a> e ative abaixo quando quiser.
            </p>
          )}
          <button type="button" className={cn(primary, 'mt-3 w-full md:w-auto')} disabled={busy || sending || !acc || !st || !pageId || !media.length} onClick={launch}>
            {busy ? 'Criando na Meta… (vídeo pode levar alguns minutos)' : sending ? 'Esperando os arquivos…' : 'Criar campanha pausada'}
          </button>
        </Step>
      </section>

      <section className={cn(box, 'mt-4 p-4')}>
        <h2 className="text-[15px] font-bold text-[#F7F5F1]">Campanhas criadas pelo Onboard</h2>
        {!launches.length ? (
          <p className="mt-2 text-[13px] text-[#8E8A86]">Nenhuma ainda.</p>
        ) : (
          <ul className="mt-2 list-none divide-y divide-[#222225] p-0">
            {launches.map((l) => {
              const a = accounts.find((x) => x.id === l.ad_account_id)
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[13px]">
                  <span className="min-w-0 flex-1">
                    <b className="text-[#F7F5F1]">{l.name}</b>
                    <span className="block text-[12px] text-[#8E8A86]">{accName(l.ad_account_id)} · {KIND_LABEL[l.kind]} · {formatBRL(l.daily_budget)}/dia · {l.meta_ad_ids.length} {pl(l.meta_ad_ids.length, 'anúncio')} · {new Date(l.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</span>
                    {l.error && <span role="alert" className="block text-[12px] text-[#FF8A90]">{l.error}</span>}
                  </span>
                  <Status s={l.status} />
                  {a && l.meta_campaign_id && <a className={cn(ghost, 'inline-flex items-center')} href={adsManagerUrl(a.externalId, l.meta_campaign_id)} target="_blank" rel="noreferrer">Gerenciador</a>}
                  {l.status === 'pausada' && <button type="button" className={primary} onClick={() => setConfirm(l)}>Ativar</button>}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {templates.length > 0 && (
        <section className={cn(box, 'mt-4 p-4')}>
          <h2 className="text-[15px] font-bold text-[#F7F5F1]">Seus modelos</h2>
          <ul className="mt-2 list-none divide-y divide-[#222225] p-0">
            {templates.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <b className="text-[#F7F5F1]">{t.name}</b>
                  <span className="block text-[12px] text-[#8E8A86]">{KIND_LABEL[t.kind]} · {DEST_LABEL[t.structure.destination]} · copiado de “{t.source?.campaign_name ?? 'campanha'}”</span>
                </span>
                <button type="button" className={ghost} onClick={async () => { if (window.confirm(`Apagar o modelo "${t.name}"?`)) { await deleteTemplateAction(ws, t.id); router.refresh() } }}>Apagar</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {importing && assets && acc && (
        <ImportModal
          campaigns={assets.campaigns}
          onClose={() => setImporting(false)}
          onSave={async (campaignId, campaignName, tname) => {
            const r = await importTemplateAction(ws, { accountId, campaignId, campaignName, name: tname })
            if (!r.ok) return r.error
            setImporting(false)
            router.refresh()
            return null
          }}
        />
      )}

      {confirm && (
        <Modal title="Ativar campanha?" description={confirm.name} onClose={() => setConfirm(null)}>
          <p className="text-[13px] text-[#ECE9E3]">
            Ao ativar, a campanha, o conjunto e os {confirm.meta_ad_ids.length} {pl(confirm.meta_ad_ids.length, 'anúncio')} passam a rodar e gastar até <b>{formatBRL(confirm.daily_budget)}/dia</b> na conta de <b>{accName(confirm.ad_account_id)}</b>.
          </p>
          <ConfirmButtons
            onNo={() => setConfirm(null)}
            onYes={async () => {
              const r = await activateAction(ws, confirm.id)
              if (!r.ok) return r.error
              setConfirm(null)
              router.refresh()
              return null
            }}
          />
        </Modal>
      )}
    </div>
  )
}

function Step({ n, title, children, last }: { n: number; title: string; children: React.ReactNode; last?: boolean }) {
  return (
    <div className={cn('grid gap-3 md:grid-cols-[180px_1fr]', !last && 'mb-5 border-b border-[#1C1C1F] pb-5')}>
      <h2 className="flex items-center gap-2 text-[14px] font-bold text-[#F7F5F1]">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#D7141F]/15 font-mono text-[11px] text-[#FF5A64]">{n}</span>
        {title}
      </h2>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function Alert({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="mt-4 rounded-[8px] border border-[#FBBF24]/40 bg-[#FBBF24]/10 p-3 text-[13px] text-[#FCD34D]">{children}</p>
}

function Status({ s }: { s: OnboardLaunch['status'] }) {
  const map = { criando: ['Criando', 'border-[#2A2A2E] text-[#AFAAA3]'], pausada: ['Pausada', 'border-[#FBBF24]/50 text-[#FCD34D]'], ativa: ['Ativa', 'border-[#34D399]/50 text-[#6EE7B7]'], falhou: ['Falhou', 'border-[#FF5A64]/50 text-[#FF8A90]'] } as const
  const [t, c] = map[s]
  return <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-bold', c)}>{t}</span>
}

function ConfirmButtons({ onNo, onYes }: { onNo: () => void; onYes: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      {err && <p role="alert" className="mt-2 text-[12px] text-[#FF8A90]">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={ghost} onClick={onNo}>Cancelar</button>
        <button type="button" className={primary} disabled={busy} onClick={async () => { setBusy(true); setErr(await onYes()); setBusy(false) }}>
          {busy ? 'Ativando…' : 'Sim, ativar'}
        </button>
      </div>
    </>
  )
}

function ImportModal({ campaigns, onClose, onSave }: { campaigns: Assets['campaigns']; onClose: () => void; onSave: (id: string, cname: string, name: string) => Promise<string | null> }) {
  const usable = campaigns.filter((c) => ['OUTCOME_TRAFFIC', 'OUTCOME_SALES', 'OUTCOME_ENGAGEMENT'].includes(c.objective))
  const [id, setId] = useState(usable[0]?.id ?? '')
  const [name, setName] = useState(usable[0] ? `Modelo · ${usable[0].name}` : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pick = usable.find((c) => c.id === id)
  return (
    <Modal title="Copiar estrutura" description="Objetivo, otimização, público e posicionamentos viram um modelo para outros clientes." onClose={onClose}>
      {!usable.length ? (
        <p className="text-[13px] text-[#8E8A86]">Esta conta não tem campanhas de Tráfego, Vendas ou Engajamento.</p>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setErr(await onSave(id, pick?.name ?? '', name))
            setBusy(false)
          }}
        >
          <span className={label}>Campanha</span>
          <select className={input} value={id} onChange={(e) => { setId(e.target.value); setName(`Modelo · ${usable.find((c) => c.id === e.target.value)?.name ?? ''}`) }}>
            {usable.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.status === 'ACTIVE' ? 'ativa' : 'pausada'}</option>)}
          </select>
          <span className={cn(label, 'mt-3')}>Nome do modelo</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
          {err && <p role="alert" className="mt-2 text-[12px] text-[#FF8A90]">{err}</p>}
          <button type="submit" className={cn(primary, 'mt-4 w-full')} disabled={busy}>{busy ? 'Lendo a campanha…' : 'Salvar modelo'}</button>
        </form>
      )}
    </Modal>
  )
}
