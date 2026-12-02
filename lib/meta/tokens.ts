/**
 * Token da Meta por conta de anúncio. SOMENTE servidor.
 *   conta emprestada pelo ADM (account_shares) → conexão do workspace de origem, só se o id da conta bater;
 *   demais → conexão do próprio workspace; a variável de ambiente legada nunca vale em workspace de acesso.
 */
import { managedAccess } from '../access'
import { createAdminClient } from '../supabaseAdmin'
import { metaConfig } from './graph'
import { workspaceTokens } from './sync'

export type TokenAccount = { id: string; external_account_id: string; meta_business_id: string | null }
export type TokenFor = (a: TokenAccount) => string | null

async function ownTokens(workspaceId: string): Promise<(bizId: string | null) => string | null> {
  const [tokens, { data: biz }, managed] = await Promise.all([
    workspaceTokens(workspaceId),
    createAdminClient().from('meta_businesses').select('id, connection_id').eq('workspace_id', workspaceId),
    managedAccess(workspaceId),
  ])
  const connByBiz = new Map((biz ?? []).map((b) => [b.id as string, b.connection_id as string]))
  const any: string | null = tokens.values().next().value ?? (managed ? null : metaConfig()?.token ?? null)
  return (bizId) => (bizId ? tokens.get(connByBiz.get(bizId) ?? '') ?? any : any)
}

export async function accountTokens(workspaceId: string): Promise<TokenFor> {
  const admin = createAdminClient()
  const [own, { data: shares }] = await Promise.all([
    ownTokens(workspaceId),
    admin.from('account_shares').select('ad_account_id, source_workspace_id, source_account_id').eq('workspace_id', workspaceId),
  ])
  const shared = new Map<string, { ext: string; token: string | null }>()
  if (shares?.length) {
    const { data: sources } = await admin.from('ad_accounts').select('id, workspace_id, external_account_id, meta_business_id').in('id', shares.map((s) => s.source_account_id))
    const resolvers = new Map<string, (bizId: string | null) => string | null>()
    for (const ws of Array.from(new Set(shares.map((s) => s.source_workspace_id as string)))) resolvers.set(ws, await ownTokens(ws))
    for (const s of shares) {
      const src = sources?.find((x) => x.id === s.source_account_id && x.workspace_id === s.source_workspace_id)
      if (src) shared.set(s.ad_account_id as string, { ext: src.external_account_id as string, token: resolvers.get(s.source_workspace_id as string)!(src.meta_business_id as string | null) })
    }
  }
  return (a) => {
    const s = shared.get(a.id)
    return s && s.ext === a.external_account_id ? s.token : own(a.meta_business_id)
  }
}
