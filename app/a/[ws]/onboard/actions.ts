'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { audit } from '../../../../lib/audit'
import { launchProblem, OBJECTIVE_KIND, PRESETS, type Creative, type Launch, type Structure } from '../../../../lib/campaigns/build'
import { activate, createCampaign, loadAssets, loadIgMedia, readStructure, searchCities, uploadMedia, type MediaIn } from '../../../../lib/campaigns/meta'
import { getWorkspaceBySlug } from '../../../../lib/db/workspaces'
import { accountTokens } from '../../../../lib/meta/tokens'
import { graphClient } from '../../../../lib/meta/write'
import { createAdminClient } from '../../../../lib/supabaseAdmin'
import { createServerClient } from '../../../../lib/supabaseServer'

type Fail = { ok: false; error: string }
const fail = (error: string): Fail => ({ ok: false, error })
const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)
const BUCKET = 'campaign-media'
const uuid = z.string().uuid()
const digits = z.string().regex(/^\d{5,25}$/)

/** Cria e liga campanhas (dinheiro do cliente): só dono ou coordenador do workspace. */
async function ctx(ws: string) {
  const workspace = await getWorkspaceBySlug(ws)
  if (!workspace) return { error: 'Workspace não encontrado.' } as const
  if (!['owner', 'coordenador'].includes(workspace.role)) return { error: 'Somente dono ou coordenador cria campanhas.' } as const
  const { data } = await createServerClient().auth.getUser()
  if (!data.user) return { error: 'Sessão expirada. Entre de novo.' } as const
  return { ws: workspace.id, slug: ws, userId: data.user.id, db: createAdminClient() } as const
}
type Ctx = Exclude<Awaited<ReturnType<typeof ctx>>, { error: string }>

/** Conta do workspace + cliente da Graph API com o token certo dela. */
async function account(c: Ctx, accountId: string) {
  const { data: a } = await c.db.from('ad_accounts').select('id, external_account_id, meta_business_id, client_id, name').eq('workspace_id', c.ws).eq('id', accountId).eq('platform', 'meta').maybeSingle()
  if (!a) return { error: 'Conta de anúncio não encontrada.' } as const
  const token = (await accountTokens(c.ws))(a as never)
  if (!token) return { error: 'Esta conta não tem conexão com o Facebook. Conecte em Configurações → Integrações.' } as const
  return { a, digits: String(a.external_account_id).replace(/^act_/, ''), g: graphClient(token) } as const
}

export async function assetsAction(ws: string, accountId: string) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(accountId).success) return fail('Conta inválida.')
  const acc = await account(c, accountId)
  if ('error' in acc) return fail(acc.error!)
  try {
    return { ok: true as const, assets: await loadAssets(acc.g, acc.digits) }
  } catch (e) {
    return fail(msg(e, 'Não consegui ler a conta na Meta.'))
  }
}

export async function igMediaAction(ws: string, accountId: string, igId: string) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(accountId).success || !digits.safeParse(igId).success) return fail('Dados inválidos.')
  const acc = await account(c, accountId)
  if ('error' in acc) return fail(acc.error!)
  try {
    return { ok: true as const, media: await loadIgMedia(acc.g, igId) }
  } catch (e) {
    return fail(msg(e, 'Não consegui ler os posts do Instagram (reconecte o Facebook aceitando o acesso ao Instagram).'))
  }
}

export async function citiesAction(ws: string, accountId: string, q: string) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(accountId).success || q.trim().length < 2) return { ok: true as const, cities: [] }
  const acc = await account(c, accountId)
  if ('error' in acc) return fail(acc.error!)
  try {
    return { ok: true as const, cities: await searchCities(acc.g, q.trim()) }
  } catch (e) {
    return fail(msg(e, 'Não consegui buscar cidades.'))
  }
}

export async function importTemplateAction(ws: string, input: unknown) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = z.object({ accountId: uuid, campaignId: digits, campaignName: z.string().max(200), name: z.string().trim().min(1, 'Dê um nome ao modelo.').max(120) }).safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  const acc = await account(c, p.data.accountId)
  if ('error' in acc) return fail(acc.error!)
  try {
    const st = await readStructure(acc.g, p.data.campaignId)
    if ('error' in st) return fail(st.error)
    const { data, error } = await c.db
      .from('campaign_templates')
      .insert({ workspace_id: c.ws, name: p.data.name, kind: OBJECTIVE_KIND[st.objective], structure: st, source: { account: acc.digits, campaign_id: p.data.campaignId, campaign_name: p.data.campaignName }, created_by: c.userId })
      .select('id')
      .single()
    if (error) return fail('Não consegui salvar o modelo.')
    await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'campaign_template.import', entityType: 'campaign_template', entityId: data.id, metadata: { kind: OBJECTIVE_KIND[st.objective] } })
    revalidatePath(`/a/${ws}/onboard`)
    return { ok: true as const, id: data.id as string }
  } catch (e) {
    return fail(msg(e, 'Não consegui ler a campanha na Meta.'))
  }
}

export async function deleteTemplateAction(ws: string, id: string) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(id).success) return fail('Modelo inválido.')
  await c.db.from('campaign_templates').delete().eq('workspace_id', c.ws).eq('id', id)
  revalidatePath(`/a/${ws}/onboard`)
  return { ok: true as const }
}

const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov' } as const

/** Link de envio direto do navegador para o Storage (privado). Imagem até 30 MB, vídeo até 50 MB (plano gratuito). */
export async function uploadUrlAction(ws: string, input: unknown) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = z.object({ mime: z.enum(Object.keys(MIME) as [keyof typeof MIME]), size: z.number().int().positive() }).safeParse(input)
  if (!p.success) return fail('Formato não aceito: use JPG, PNG, WEBP, MP4 ou MOV.')
  const isVideo = p.data.mime.startsWith('video/')
  if (p.data.size > (isVideo ? 50 : 30) * 1024 * 1024) return fail(isVideo ? 'Vídeo acima de 50 MB: comprima antes de enviar.' : 'Imagem acima de 30 MB.')
  const path = `${c.ws}/${randomUUID()}.${MIME[p.data.mime]}`
  const { data, error } = await c.db.storage.from(BUCKET).createSignedUploadUrl(path)
  if (error || !data) return fail('Não consegui preparar o envio do arquivo.')
  return { ok: true as const, path, token: data.token }
}

/** Assinatura real do arquivo (não confia na extensão). */
function imageKind(b: Buffer): boolean {
  return (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP')
}

const mediaSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('instagram'), mediaId: digits, label: z.string().max(140) }),
  z.object({ type: z.enum(['image', 'video']), path: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|mov)$/), label: z.string().max(140) }),
])
const launchSchema = z.object({
  accountId: uuid,
  templateId: z.string().min(1).max(60),
  launch: z.object({
    name: z.string().trim().min(1).max(200),
    dailyBudget: z.number().min(6).max(100000),
    pageId: digits,
    igUserId: digits.nullable(),
    pixelId: digits.nullable(),
    link: z.string().max(1000).nullable(),
    message: z.string().max(2000),
    headline: z.string().max(200),
    cta: z.string().regex(/^[A-Z_]{3,40}$/),
    geo: z.union([z.object({ kind: z.literal('brasil') }), z.object({ kind: z.literal('cidade'), key: z.string().regex(/^\d{1,12}$/), radiusKm: z.number().min(1).max(80) })]).nullable(),
    ageMin: z.number().int().min(13).max(65),
    ageMax: z.number().int().min(13).max(65),
  }),
  media: z.array(mediaSchema).min(1).max(10),
})

/** Cria a campanha PAUSADA na conta do cliente. Nada começa a gastar aqui. */
export async function launchAction(ws: string, input: unknown) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  const p = launchSchema.safeParse(input)
  if (!p.success) return fail(p.error.issues[0]?.message ?? 'Dados inválidos.')
  const { accountId, templateId, media } = p.data
  const l: Launch = p.data.launch
  if (media.some((m) => m.type !== 'instagram' && !m.path.startsWith(`${c.ws}/`))) return fail('Arquivo de outro workspace.')

  let st: Structure | null = PRESETS.find((x) => x.id === templateId)?.structure ?? null
  if (!st && uuid.safeParse(templateId).success) {
    const { data } = await c.db.from('campaign_templates').select('structure').eq('workspace_id', c.ws).eq('id', templateId).maybeSingle()
    st = (data?.structure as Structure | undefined) ?? null
  }
  if (!st) return fail('Modelo não encontrado.')
  const placeholder: Creative[] = media.map((m) => (m.type === 'instagram' ? { type: 'instagram', mediaId: m.mediaId, label: m.label } : { type: 'image', hash: 'x', label: m.label }))
  const problem = launchProblem(st, l, placeholder)
  if (problem) return fail(problem)

  const acc = await account(c, accountId)
  if ('error' in acc) return fail(acc.error!)
  const { data: row, error } = await c.db
    .from('campaign_launches')
    .insert({
      workspace_id: c.ws,
      ad_account_id: accountId,
      client_id: acc.a.client_id,
      template_id: uuid.safeParse(templateId).success ? templateId : null,
      kind: OBJECTIVE_KIND[st.objective],
      name: l.name,
      daily_budget: l.dailyBudget,
      request: { template: templateId, destination: st.destination, creatives: media.map((m) => ({ type: m.type, label: m.label })), geo: l.geo, age: [l.ageMin, l.ageMax] },
      created_by: c.userId,
    })
    .select('id')
    .single()
  if (error || !row) return fail('Não consegui registrar o lançamento.')
  const done = async (patch: Record<string, unknown>) => c.db.from('campaign_launches').update(patch).eq('workspace_id', c.ws).eq('id', row.id)

  try {
    const storage = c.db.storage.from(BUCKET)
    const creatives: Creative[] = []
    for (const m of media) {
      let input: MediaIn
      if (m.type === 'instagram') input = m
      else if (m.type === 'image') {
        const { data: blob } = await storage.download(m.path)
        if (!blob) throw new Error(`Não achei o arquivo "${m.label}". Envie de novo.`)
        const bytes = Buffer.from(await blob.arrayBuffer())
        if (!imageKind(bytes)) throw new Error(`"${m.label}" não é uma imagem JPG, PNG ou WEBP de verdade.`)
        input = { type: 'image', bytes, label: m.label }
      } else {
        const { data: signed } = await storage.createSignedUrl(m.path, 3600)
        if (!signed?.signedUrl) throw new Error(`Não achei o vídeo "${m.label}". Envie de novo.`)
        input = { type: 'video', url: signed.signedUrl, label: m.label }
      }
      creatives.push(await uploadMedia(acc.g, acc.digits, input))
    }
    const r = await createCampaign(acc.g, acc.digits, st, l, creatives)
    await done({ status: 'pausada', meta_campaign_id: r.campaignId, meta_adset_id: r.adsetId, meta_ad_ids: r.adIds, error: null })
    const paths = media.flatMap((m) => (m.type === 'instagram' ? [] : [m.path]))
    if (paths.length) await storage.remove(paths).catch(() => undefined) // a Meta já tem a cópia dela
    await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'campaign.create_paused', entityType: 'campaign_launch', entityId: row.id, metadata: { kind: OBJECTIVE_KIND[st.objective], ads: r.adIds.length, budget: l.dailyBudget } })
    revalidatePath(`/a/${ws}/onboard`)
    return { ok: true as const, id: row.id as string, campaignId: r.campaignId, account: acc.digits }
  } catch (e) {
    const error = msg(e, 'A Meta recusou a campanha.')
    await done({ status: 'falhou', error: error.slice(0, 500) })
    revalidatePath(`/a/${ws}/onboard`)
    return fail(error)
  }
}

/** Liga a campanha criada (começa a gastar o orçamento do cliente). Clique separado, com confirmação na tela. */
export async function activateAction(ws: string, id: string) {
  const c = await ctx(ws)
  if ('error' in c) return fail(c.error!)
  if (!uuid.safeParse(id).success) return fail('Campanha inválida.')
  const { data: r } = await c.db.from('campaign_launches').select('ad_account_id, status, meta_campaign_id, meta_adset_id, meta_ad_ids').eq('workspace_id', c.ws).eq('id', id).maybeSingle()
  if (!r || r.status !== 'pausada' || !r.meta_campaign_id || !r.meta_adset_id) return fail('Só dá para ativar uma campanha criada e pausada.')
  const acc = await account(c, r.ad_account_id)
  if ('error' in acc) return fail(acc.error!)
  try {
    await activate(acc.g, { campaignId: r.meta_campaign_id, adsetId: r.meta_adset_id, adIds: r.meta_ad_ids ?? [] })
  } catch (e) {
    return fail(msg(e, 'A Meta não ativou a campanha.'))
  }
  await c.db.from('campaign_launches').update({ status: 'ativa', activated_by: c.userId, activated_at: new Date().toISOString() }).eq('workspace_id', c.ws).eq('id', id)
  await audit({ workspaceId: c.ws, actorType: 'user', actorId: c.userId, action: 'campaign.activate', entityType: 'campaign_launch', entityId: id, metadata: {} })
  revalidatePath(`/a/${ws}/onboard`)
  return { ok: true as const }
}
