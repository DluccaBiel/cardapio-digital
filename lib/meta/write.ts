/**
 * Meta Graph API — chamadas que CRIAM/ALTERAM (campanhas do Onboard). SOMENTE servidor.
 * Diferente de graphGet, devolve a mensagem que a Meta escreve para pessoas (error_user_msg), para o painel
 * dizer o que corrigir. Token nunca em log.
 */
import { authParams, graphBase, graphVersion, MetaError } from './graph'

export type Graph = {
  get<T = any>(path: string, params?: Record<string, string>): Promise<T>
  post<T = any>(path: string, params: Record<string, unknown>): Promise<T>
  del(path: string): Promise<void>
}

const enc = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v))

/** Mensagem legível de um erro da Meta (sem token). */
export function metaMessage(json: any, status: number): string {
  const e = json?.error ?? {}
  const code = Number(e.code) || status
  const human = [e.error_user_title, e.error_user_msg].filter(Boolean).join(': ')
  if (human) return human.slice(0, 400)
  if (code === 190) return 'Acesso ao Facebook expirado ou revogado — reconecte em Configurações → Integrações.'
  if (code === 200 || code === 10 || code === 3) return 'Sem permissão para criar anúncios nesta conta (reconecte o Facebook aceitando "Gerenciar anúncios" e confira seu acesso à conta).'
  if (code === 4 || code === 17 || code === 613 || code === 80004) return 'Limite de chamadas da Meta atingido. Tente de novo em alguns minutos.'
  return String(e.message ?? `Meta respondeu erro ${code}.`).replace(/access_token=[^&\s]+/g, 'access_token=…').slice(0, 300)
}

async function call(method: 'GET' | 'POST' | 'DELETE', url: string, body?: URLSearchParams) {
  let res: Response
  try {
    res = await fetch(url, { method, body, cache: 'no-store', signal: AbortSignal.timeout(90_000), headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined })
  } catch (e) {
    throw new MetaError((e as { name?: string })?.name === 'TimeoutError' ? 'A Meta demorou demais para responder.' : 'Sem conexão com a Meta.')
  }
  const json = (await res.json().catch(() => null)) as any
  if (!res.ok || json?.error) {
    console.error('[meta-write] erro', { method, path: new URL(url).pathname, status: res.status, code: json?.error?.code, subcode: json?.error?.error_subcode })
    throw new MetaError(metaMessage(json, res.status), Number(json?.error?.code) || res.status)
  }
  return json
}

/** Cliente da Graph API com um token (appsecret_proof incluído). `path` sem barra inicial, ex.: "act_1/campaigns". */
export function graphClient(token: string): Graph {
  const base = () => `${graphBase()}/${graphVersion()}/`
  return {
    get: (path, params = {}) => call('GET', `${base()}${path}?${authParams(token, params)}`),
    post: (path, params) => {
      const body = authParams(token, Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, enc(v)])))
      return call('POST', `${base()}${path}`, body)
    },
    del: async (path) => {
      await call('DELETE', `${base()}${path}?${authParams(token)}`)
    },
  }
}
