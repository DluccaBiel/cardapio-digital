/**
 * Cliente da Evolution API (v2) — servidor de WhatsApp por QR que fica ligado 24 h fora da Vercel.
 * O painel (Vercel) só faz chamadas HTTP: gerar QR, ler status, listar grupos e enviar mensagens.
 *
 * Env (somente servidor): EVOLUTION_API_URL (ex.: https://whatsapp.seudominio.com) e EVOLUTION_API_KEY
 * (AUTHENTICATION_API_KEY global da Evolution). Nunca usar em componente 'use client'.
 */

const TIMEOUT_MS = 20_000

export class EvolutionError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'EvolutionError'
  }
}

export function evolutionConfig(): { url: string; key: string } | null {
  const url = process.env.EVOLUTION_API_URL?.trim().replace(/\/+$/, '')
  const key = process.env.EVOLUTION_API_KEY?.trim()
  return url && key ? { url, key } : null
}

/** Uma instância (um número de WhatsApp) por workspace. */
export function instanceName(workspaceId: string): string {
  return `undercut-${workspaceId.replace(/-/g, '').slice(0, 16)}`
}

function errorText(json: any): string | null {
  const m = json?.response?.message ?? json?.message ?? json?.error
  if (Array.isArray(m)) return m.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' · ').slice(0, 300)
  return typeof m === 'string' ? m.slice(0, 300) : null
}

async function call<T>(path: string, init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const cfg = evolutionConfig()
  if (!cfg) throw new EvolutionError('Servidor do WhatsApp não configurado (EVOLUTION_API_URL e EVOLUTION_API_KEY na Vercel).')
  let res: Response
  try {
    res = await fetch(cfg.url + path, {
      method: init.method ?? 'GET',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'TimeoutError' || name === 'AbortError') throw new EvolutionError('O servidor do WhatsApp demorou demais para responder. Tente de novo em instantes.')
    throw new EvolutionError('Servidor do WhatsApp fora do ar ou inacessível.')
  }
  const text = await res.text()
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new EvolutionError('Chave do servidor do WhatsApp recusada (EVOLUTION_API_KEY).', res.status)
    throw new EvolutionError(errorText(json) ?? `Servidor do WhatsApp respondeu ${res.status}.`, res.status)
  }
  return json as T
}

const enc = encodeURIComponent

export type EvoState = 'open' | 'connecting' | 'close'
export type EvoInstance = { name: string; connectionStatus: EvoState | string; ownerJid: string | null; profileName: string | null }

/** Instância existente ou null. */
export async function fetchInstance(name: string): Promise<EvoInstance | null> {
  try {
    const list = await call<any>(`/instance/fetchInstances?instanceName=${enc(name)}`)
    const arr: any[] = Array.isArray(list) ? list : list ? [list] : []
    const raw = arr.find((x) => (x?.name ?? x?.instance?.instanceName) === name) ?? arr[0]
    if (!raw) return null
    const i = raw.instance ?? raw
    return {
      name: i.name ?? i.instanceName ?? name,
      connectionStatus: i.connectionStatus ?? i.status ?? 'close',
      ownerJid: i.ownerJid ?? i.owner ?? null,
      profileName: i.profileName ?? null,
    }
  } catch (e) {
    if (e instanceof EvolutionError && (e.status === 404 || e.status === 400)) return null
    throw e
  }
}

export async function createInstance(name: string): Promise<void> {
  await call('/instance/create', { method: 'POST', body: { instanceName: name, integration: 'WHATSAPP-BAILEYS', qrcode: true } })
}

/** Avisos da Evolution para o painel (QR novo, conectou/caiu, mensagem recebida). Melhor esforço. */
export async function setWebhook(name: string, url: string): Promise<void> {
  await call(`/webhook/set/${enc(name)}`, {
    method: 'POST',
    body: { webhook: { enabled: true, url, byEvents: false, base64: false, events: ['QRCODE_UPDATED', 'CONNECTION_UPDATE', 'MESSAGES_UPSERT'] } },
  })
}

/** Pede o QR (data URL) — ou null se a instância já está conectada. */
export async function connect(name: string, timeoutMs?: number): Promise<{ qr: string | null; state: EvoState | null }> {
  const r = await call<any>(`/instance/connect/${enc(name)}`, { timeoutMs })
  const state = (r?.instance?.state ?? r?.state ?? null) as EvoState | null
  const b64: string | null = r?.base64 ?? r?.qrcode?.base64 ?? null
  return { qr: b64 ? (b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`) : null, state }
}

export async function connectionState(name: string, timeoutMs?: number): Promise<EvoState> {
  const r = await call<any>(`/instance/connectionState/${enc(name)}`, { timeoutMs })
  return (r?.instance?.state ?? r?.state ?? 'close') as EvoState
}

export async function logout(name: string): Promise<void> {
  await call(`/instance/logout/${enc(name)}`, { method: 'DELETE' })
}

export type EvoGroup = { jid: string; name: string; participants: number }

/** Com centenas de grupos a Evolution leva ~1 min (244 grupos ≈ 54 s): limite próprio, abaixo dos 100 s do túnel. */
const GROUPS_TIMEOUT_MS = 95_000

export async function fetchGroups(name: string): Promise<EvoGroup[]> {
  const r = await call<any>(`/group/fetchAllGroups/${enc(name)}?getParticipants=false`, { timeoutMs: GROUPS_TIMEOUT_MS })
  const arr: any[] = Array.isArray(r) ? r : (r?.groups ?? [])
  return arr
    .filter((g) => typeof g?.id === 'string' && /@g\.us$/.test(g.id))
    .map((g) => ({ jid: g.id as string, name: String(g.subject ?? '').slice(0, 200), participants: Number(g.size ?? g.participants?.length ?? 0) || 0 }))
}

/** JID e nome do grupo a partir do código do link de convite (o número precisa ser participante para enviar). */
export async function inviteInfo(name: string, code: string): Promise<{ jid: string; subject: string }> {
  const r = await call<any>(`/group/inviteInfo/${enc(name)}?inviteCode=${enc(code)}`)
  const jid = String(r?.id ?? r?.jid ?? '')
  if (!/@g\.us$/.test(jid)) throw new EvolutionError('Link do grupo inválido ou expirado (LP_LEADS_GROUP).')
  return { jid, subject: String(r?.subject ?? '').slice(0, 200) }
}

export async function sendText(name: string, number: string, text: string): Promise<void> {
  await call(`/message/sendText/${enc(name)}`, { method: 'POST', body: { number, text } })
}

/** Imagem PNG (base64 cru, sem o prefixo data:) com legenda. */
export async function sendImage(name: string, number: string, base64: string, caption: string): Promise<void> {
  await call(`/message/sendMedia/${enc(name)}`, {
    method: 'POST',
    body: { number, mediatype: 'image', mimetype: 'image/png', caption, media: base64, fileName: 'relatorio.png' },
  })
}

/** "Digitando…" por alguns segundos (melhor esforço). */
export async function sendTyping(name: string, number: string, ms: number): Promise<void> {
  await call(`/chat/sendPresence/${enc(name)}`, { method: 'POST', body: { number, presence: 'composing', delay: ms } }).catch(() => undefined)
}

/** JID de quem tem WhatsApp entre as variações do número (ou null). */
export async function whatsappJid(name: string, numbers: string[]): Promise<string | null> {
  const r = await call<any>(`/chat/whatsappNumbers/${enc(name)}`, { method: 'POST', body: { numbers } })
  const arr: any[] = Array.isArray(r) ? r : []
  const hit = arr.find((x) => x?.exists)
  return hit ? String(hit.jid ?? `${hit.number}@s.whatsapp.net`) : null
}
