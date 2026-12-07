import { pixMenuAllowed } from './access-menus'
import { createAdminClient } from './supabaseAdmin'

export type ManagedAccess = { id: string; parent_workspace_id: string; can_edit: boolean; menus: string[] }

/** Regra do acesso quando o workspace foi criado pelo ADM para alguém (null = workspace comum). SOMENTE servidor. */
export async function managedAccess(workspaceId: string): Promise<ManagedAccess | null> {
  const { data, error } = await createAdminClient()
    .from('workspace_accesses')
    .select('id, parent_workspace_id, can_edit, menus')
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') return null // migration ainda não aplicada
    throw new Error('Não consegui conferir as permissões do workspace.')
  }
  return (data as ManagedAccess | null) ?? null
}

/** Abastecimento PIX liberado neste workspace? (workspace comum: sim; de acesso: só gestor com o menu). */
export async function pixAllowed(workspaceId: string): Promise<boolean> {
  return pixMenuAllowed(await managedAccess(workspaceId))
}
