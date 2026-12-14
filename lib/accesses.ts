/** Clientes do ADM copiados para o workspace de um acesso. SOMENTE servidor (service role, depois de validar o ADM). */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Deixa o workspace do acesso exatamente com estes clientes emprestados (os próprios da pessoa não mudam). */
export async function setSharedClients(admin: SupabaseClient, sourceWs: string, targetWs: string, sourceClientIds: string[]): Promise<string | null> {
  const wanted = Array.from(new Set(sourceClientIds))
  const [{ data: sources, error: e1 }, { data: current, error: e2 }] = await Promise.all([
    wanted.length
      ? admin.from('clients').select('id, name, niche').eq('workspace_id', sourceWs).is('archived_at', null).in('id', wanted)
      : Promise.resolve({ data: [] as { id: string; name: string; niche: string }[], error: null }),
    admin.from('client_shares').select('client_id, source_client_id').eq('workspace_id', targetWs).eq('source_workspace_id', sourceWs),
  ])
  if (e1 || e2) return 'Não consegui ler os clientes.'
  if ((sources ?? []).length !== wanted.length) return 'Um dos clientes escolhidos não existe neste workspace.'

  // Retirados: apaga a cópia (contas emprestadas primeiro; a FK limpa os vínculos).
  for (const c of (current ?? []).filter((c) => !wanted.includes(c.source_client_id as string))) {
    const { data: accs } = await admin.from('ad_accounts').select('id').eq('workspace_id', targetWs).eq('client_id', c.client_id)
    const ids = (accs ?? []).map((a) => a.id as string)
    if (ids.length) {
      const { data: shared } = await admin.from('account_shares').select('ad_account_id').eq('workspace_id', targetWs).in('ad_account_id', ids)
      const sharedIds = (shared ?? []).map((s) => s.ad_account_id as string)
      if (sharedIds.length) {
        const { error } = await admin.from('ad_accounts').delete().eq('workspace_id', targetWs).in('id', sharedIds)
        if (error) return 'Não consegui retirar as contas do cliente.'
      }
    }
    const { error } = await admin.from('clients').delete().eq('workspace_id', targetWs).eq('id', c.client_id)
    if (error) return 'Não consegui retirar o cliente.'
  }

  for (const src of sources ?? []) {
    let clientId = current?.find((c) => c.source_client_id === src.id)?.client_id as string | undefined
    if (!clientId) {
      const { data: created, error } = await admin.from('clients').insert({ workspace_id: targetWs, name: src.name, niche: src.niche }).select('id').single()
      if (error || !created) return `Não consegui adicionar ${src.name}.`
      clientId = created.id as string
      const { error: linkErr } = await admin.from('client_shares').insert({ workspace_id: targetWs, client_id: clientId, source_workspace_id: sourceWs, source_client_id: src.id })
      if (linkErr) {
        await admin.from('clients').delete().eq('workspace_id', targetWs).eq('id', clientId)
        return `Não consegui adicionar ${src.name}.`
      }
    }
    const { data: accounts } = await admin.from('ad_accounts').select('*').eq('workspace_id', sourceWs).eq('client_id', src.id).eq('platform', 'meta')
    for (const a of accounts ?? []) {
      const { data: existing } = await admin.from('ad_accounts').select('id').eq('workspace_id', targetWs).eq('platform', 'meta').eq('external_account_id', a.external_account_id).maybeSingle()
      if (existing) {
        await admin.from('ad_accounts').update({ client_id: clientId, is_watched: true }).eq('workspace_id', targetWs).eq('id', existing.id)
        continue
      }
      const { id: sourceId, workspace_id: _w, client_id: _c, meta_business_id: _b, created_at: _cr, updated_at: _u, ...rest } = a
      const { data: copy, error } = await admin
        .from('ad_accounts')
        .insert({ ...rest, workspace_id: targetWs, client_id: clientId, meta_business_id: null, is_watched: true })
        .select('id')
        .single()
      if (error || !copy) return `Não consegui adicionar a conta de ${src.name}.`
      const { error: shareErr } = await admin.from('account_shares').insert({ workspace_id: targetWs, ad_account_id: copy.id, source_workspace_id: sourceWs, source_account_id: sourceId })
      if (shareErr) return `Não consegui vincular a conta de ${src.name}.`
    }
  }
  return null
}

/** Campos da conta que são do workspace de destino (escolhas da pessoa) — nunca copiados por cima. */
const OWN_FIELDS = new Set(['id', 'workspace_id', 'client_id', 'meta_business_id', 'is_watched', 'funding_override', 'created_at', 'updated_at'])
const copied = (a: Record<string, unknown>) => Object.fromEntries(Object.entries(a).filter(([k]) => !OWN_FIELDS.has(k)))

/**
 * "Buscar contas da BM" num workspace de acesso com "Ver e editar" e sem Facebook próprio:
 * traz TODAS as contas Meta do ADM (o portfólio dele), lidas pela conexão do ADM (account_shares).
 * Chegam sem acompanhar e sem cliente — a pessoa escolhe as que cuida. Contas já existentes só têm
 * os números atualizados; acompanhar/cliente/correção Pix-cartão da pessoa ficam como estão.
 */
export async function syncPortfolioFromParent(admin: SupabaseClient, targetWs: string, sourceWs: string): Promise<{ total: number; created: number; updated: number; errors: string[] }> {
  const errors: string[] = []
  const [{ data: sources, error: e1 }, { data: shares, error: e2 }, { data: mine, error: e3 }] = await Promise.all([
    admin.from('ad_accounts').select('*').eq('workspace_id', sourceWs).eq('platform', 'meta'),
    admin.from('account_shares').select('ad_account_id, source_account_id').eq('workspace_id', targetWs).eq('source_workspace_id', sourceWs),
    admin.from('ad_accounts').select('id, external_account_id').eq('workspace_id', targetWs).eq('platform', 'meta'),
  ])
  if (e1 || e2 || e3) throw new Error('Não consegui ler as contas do portfólio.')
  const sharedBySource = new Map((shares ?? []).map((s) => [s.source_account_id as string, s.ad_account_id as string]))
  const mineByExt = new Map((mine ?? []).map((a) => [a.external_account_id as string, a.id as string]))

  let created = 0
  let updated = 0
  for (const src of (sources ?? []) as Record<string, unknown>[]) {
    const sourceId = src.id as string
    const shared = sharedBySource.get(sourceId)
    if (shared) {
      const { error } = await admin.from('ad_accounts').update(copied(src)).eq('workspace_id', targetWs).eq('id', shared)
      if (error) errors.push(`${src.name}: não consegui atualizar.`)
      else updated += 1
      continue
    }
    // Conta que a pessoa já tem por conta própria (Facebook dela): não mexe.
    if (mineByExt.has(src.external_account_id as string)) continue
    const { data: copy, error } = await admin
      .from('ad_accounts')
      .insert({ ...copied(src), workspace_id: targetWs, client_id: null, meta_business_id: null, is_watched: false })
      .select('id')
      .single()
    if (error || !copy) {
      errors.push(`${src.name}: não consegui adicionar.`)
      continue
    }
    const { error: shareErr } = await admin.from('account_shares').insert({ workspace_id: targetWs, ad_account_id: copy.id, source_workspace_id: sourceWs, source_account_id: sourceId })
    if (shareErr) {
      await admin.from('ad_accounts').delete().eq('workspace_id', targetWs).eq('id', copy.id)
      errors.push(`${src.name}: não consegui vincular.`)
      continue
    }
    created += 1
  }
  return { total: created + updated, created, updated, errors }
}
