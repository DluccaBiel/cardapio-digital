/** Menus que o ADM pode liberar para um acesso (puro: servidor e navegador). Prospecção e SDR usam o e-mail/IA do ADM e ficam fora. */
export const ACCESS_MENUS = [
  { key: 'visao-geral', label: 'Visão geral e clientes' },
  { key: 'contas', label: 'Contas de anúncio' },
  { key: 'abastecimento-pix', label: 'Abastecimento PIX (só com "Ver e editar")' },
  { key: 'onboard', label: 'Onboard (campanhas)' },
  { key: 'relatorios', label: 'Relatórios' },
  { key: 'extensoes', label: 'Extensões' },
] as const

/** Gestor: dashboard, contas, abastecimento e relatórios (WhatsApp e grupos ficam em Relatórios), com o próprio Facebook. */
export const GESTOR_MENUS = ['visao-geral', 'contas', 'abastecimento-pix', 'relatorios']

/** Abastecimento PIX num workspace de acesso: só com o menu liberado e permissão de edição. */
export const pixMenuAllowed = (a: { can_edit: boolean; menus: string[] } | null) => !a || (a.can_edit && a.menus.includes('abastecimento-pix'))

export const isAccessMenu = (k: string) => ACCESS_MENUS.some((m) => m.key === k)

/** Seções da URL (/a/{ws}/{seção}) liberadas. Visão geral sempre; Configurações só para quem pode editar (conectar o Facebook). */
export function allowedSections(menus: string[], canEdit: boolean): string[] {
  return ['visao-geral', 'clientes', ...menus.filter(isAccessMenu), ...(canEdit ? ['configuracoes'] : [])]
}

/** /a/{ws}/{seção}/... → seção (null = raiz do workspace). */
export function sectionOf(path: string): string | null {
  return /^\/a\/[^/]+\/([^/?#]+)/.exec(path)?.[1] ?? null
}
