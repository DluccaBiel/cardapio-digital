/** Menus que o ADM pode liberar para um acesso (puro: servidor e navegador). Prospecção e SDR usam o e-mail/IA do ADM e ficam fora. */
export const ACCESS_MENUS = [
  { key: 'visao-geral', label: 'Visão geral e clientes' },
  { key: 'contas', label: 'Contas de anúncio' },
  { key: 'onboard', label: 'Onboard (campanhas)' },
  { key: 'relatorios', label: 'Relatórios' },
  { key: 'extensoes', label: 'Extensões' },
] as const

export const isAccessMenu = (k: string) => ACCESS_MENUS.some((m) => m.key === k)

/** Seções da URL (/a/{ws}/{seção}) liberadas. Visão geral sempre; Configurações só para quem pode editar (conectar o Facebook). */
export function allowedSections(menus: string[], canEdit: boolean): string[] {
  return ['visao-geral', 'clientes', ...menus.filter(isAccessMenu), ...(canEdit ? ['configuracoes'] : [])]
}

/** /a/{ws}/{seção}/... → seção (null = raiz do workspace). */
export function sectionOf(path: string): string | null {
  return /^\/a\/[^/]+\/([^/?#]+)/.exec(path)?.[1] ?? null
}
