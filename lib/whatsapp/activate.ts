/**
 * Botão "Ativar WhatsApp" (Relatórios): religa o número SEM QR sempre que possível.
 *
 *   1. Servidor do WhatsApp (Evolution) respondendo e sessão caída → pede para religar com a sessão salva e
 *      espera abrir. Só mostra QR se a Evolution devolver um (o celular desvinculou o aparelho).
 *   2. Servidor sem resposta (PC/túnel/Docker fora) ou sessão presa em "conectando" → registra um pedido de
 *      ativação (audit_log `whatsapp.activate_requested`). O vigia do PC (infra/evolution-local/manter-whatsapp.ps1)
 *      recebe o pedido na resposta de /api/cron/whatsapp e religa Docker, Evolution e túnel sozinho.
 *
 * A tela repete a chamada (sem novo pedido) até ficar "ready" ou "qr".
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { audit } from '../audit'
import * as evo from './evolution'
import { refreshStatus, webhookUrl, type LiveStatus } from './session'

export const ACTIVATE_REQUEST = 'whatsapp.activate_requested'
/** Pedido ao PC vale por este tempo (o vigia confere a cada ~1 min). */
export const ACTIVATE_WINDOW_MS = 15 * 60_000

export type ActivatePhase = 'ready' | 'qr' | 'connecting' | 'pc' | 'not_configured'
export type ActivateResult = { phase: ActivatePhase; live: LiveStatus; askedPc: boolean }

type Deps = { sleep: (ms: number) => Promise<void>; now: () => number }
const realDeps: Deps = { sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), now: () => Date.now() }

/** Registra o pedido para o vigia do PC (no máx. 1 a cada 2 min por workspace). */
async function askPc(db: SupabaseClient, workspaceId: string, actorId: string | null): Promise<void> {
  const since = new Date(Date.now() - 2 * 60_000).toISOString()
  const { data } = await db.from('audit_log').select('id').eq('workspace_id', workspaceId).eq('action', ACTIVATE_REQUEST).gte('created_at', since).limit(1)
  if (data?.length) return
  await audit({ workspaceId, actorType: actorId ? 'user' : 'system', actorId, action: ACTIVATE_REQUEST, entityType: 'whatsapp_session', entityId: workspaceId })
}

/** Último pedido de ativação ainda válido (qualquer workspace) — lido pelo cron para avisar o vigia do PC. */
export async function pendingActivation(db: SupabaseClient, now = Date.now()): Promise<string | null> {
  const { data } = await db
    .from('audit_log')
    .select('created_at')
    .eq('action', ACTIVATE_REQUEST)
    .gte('created_at', new Date(now - ACTIVATE_WINDOW_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
  return (data?.[0]?.created_at as string | undefined) ?? null
}

/**
 * request=true: clique no botão (pode registrar pedido ao PC). request=false: a tela conferindo de novo.
 * Nunca lança: falhas viram fase "pc" (servidor sem resposta).
 */
export async function activate(
  db: SupabaseClient,
  workspaceId: string,
  opts: { request: boolean; actorId: string | null; waitMs?: number },
  deps: Deps = realDeps,
): Promise<ActivateResult> {
  if (!evo.evolutionConfig()) return { phase: 'not_configured', live: await refreshStatus(db, workspaceId), askedPc: false }
  const name = evo.instanceName(workspaceId)
  const waitMs = opts.waitMs ?? 14_000

  let state: evo.EvoState | null = null
  try {
    state = await evo.connectionState(name, 10_000)
  } catch (e) {
    if (e instanceof evo.EvolutionError && (e.status === 404 || e.status === 400)) {
      // Instância sumiu do servidor: cria de novo (vai pedir QR, o vínculo antigo não existe mais).
      try {
        await evo.createInstance(name)
        state = 'close'
      } catch {
        state = null
      }
    }
  }

  if (state === null) {
    if (opts.request) await askPc(db, workspaceId, opts.actorId)
    return { phase: 'pc', live: await refreshStatus(db, workspaceId), askedPc: opts.request }
  }

  let qr: string | null = null
  if (state === 'close') {
    const hook = webhookUrl()
    if (hook) await evo.setWebhook(name, hook).catch(() => undefined)
    try {
      const r = await evo.connect(name, 15_000)
      if (r.state === 'open') state = 'open'
      qr = r.qr
    } catch {
      /* segue conferindo o estado */
    }
  }
  const until = deps.now() + waitMs
  while (state !== 'open' && deps.now() < until) {
    await deps.sleep(2000)
    try {
      state = await evo.connectionState(name, 8000)
    } catch {
      break
    }
  }

  if (state === 'open') return { phase: 'ready', live: await refreshStatus(db, workspaceId), askedPc: false }

  if (qr) {
    // O celular desvinculou o aparelho: só lendo o QR de novo.
    const now = new Date().toISOString()
    await db
      .from('whatsapp_sessions')
      .upsert({ workspace_id: workspaceId, desired_state: 'connected', status: 'qr', qr_data_url: qr, qr_updated_at: now, last_error: null, worker_seen_at: now }, { onConflict: 'workspace_id' })
    return { phase: 'qr', live: await refreshStatus(db, workspaceId), askedPc: false }
  }

  // Preso em "conectando" (conexão morta dentro da Evolution): o vigia do PC reinicia a Evolution sem QR.
  if (opts.request) await askPc(db, workspaceId, opts.actorId)
  return { phase: 'connecting', live: await refreshStatus(db, workspaceId), askedPc: opts.request }
}
