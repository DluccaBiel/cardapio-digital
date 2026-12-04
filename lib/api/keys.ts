import { createHash, randomBytes } from 'crypto'

/** Escopos aceitos (docs/api.md §2). */
export const API_SCOPES = [
  'clientes:ler',
  'clientes:escrever',
  'catalogo:ler',
  'catalogo:escrever',
  'pesquisa:ler',
  'webhooks:gerenciar',
  'extensoes:ler',
  'sdr:ler',
  'sdr:escrever',
  'relatorios:ler',
  'relatorios:escrever',
  'pix:ler',
  'pix:escrever',
] as const
export type ApiScope = (typeof API_SCOPES)[number]

/**
 * Escopos mínimos para as extensões Undercut (iFood, Cardápio Web, Anota AI).
 * `pesquisa:ler` permite pedir pesquisas ao agente do Undercut (somente leitura).
 */
export const IFOOD_EXTENSION_SCOPES: ApiScope[] = ['clientes:ler', 'catalogo:ler', 'catalogo:escrever', 'pesquisa:ler']

/** Extensão "Undercut · SDR WhatsApp": só o SDR (leads, funil, notas, fila de envio). */
export const SDR_EXTENSION_SCOPES: ApiScope[] = ['sdr:ler', 'sdr:escrever']

/** Extensão "Undercut · Abastecimento PIX": lê a fila e entrega o Pix para conferência (nunca envia). */
export const PIX_EXTENSION_SCOPES: ApiScope[] = ['pix:ler', 'pix:escrever']

/** Chave que o robô local cria a cada boot: SDR + relatórios (PNG e disparo automático nos grupos). */
export const WORKER_SCOPES: ApiScope[] = ['sdr:ler', 'sdr:escrever', 'relatorios:ler', 'relatorios:escrever']

/**
 * Gera uma chave `ck_live_<43 chars base64url>` (256 bits aleatórios).
 * O valor em claro é devolvido UMA vez; o banco guarda só o hash.
 */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = `ck_live_${randomBytes(32).toString('base64url')}`
  return { key, prefix: key.slice(0, 12), hash: hashApiKey(key) }
}

/**
 * SHA-256 hex da chave. Sem salt por decisão (docs/decisoes-em-aberto.md #3):
 * a chave tem 256 bits de entropia — salt não acrescenta proteção contra força
 * bruta e impediria o lookup indexado por `key_hash` (unique).
 */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

export function looksLikeApiKey(value: string | null): value is string {
  return Boolean(value && /^ck_live_[A-Za-z0-9_-]{43}$/.test(value))
}
