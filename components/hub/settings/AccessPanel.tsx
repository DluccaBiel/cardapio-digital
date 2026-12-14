'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { createAccessAction, newAccessLinkAction, newAccessPasswordAction, setAccessBlockedAction, updateAccessAction } from '@/app/a/[ws]/configuracoes/access-actions'
import { Modal } from '@/components/hub/ui'
import { ACCESS_MENUS, GESTOR_MENUS } from '@/lib/access-menus'
import { pl } from '@/lib/format'

export type SettingsAccess = {
  id: string
  label: string
  slug: string
  canEdit: boolean
  menus: string[]
  clients: string[]
  email: string | null
  lastSignIn: string | null
  state: 'pending' | 'expired' | 'active' | 'blocked'
}
type Form = { label: string; canEdit: boolean; menus: string[]; clients: string[] }

const STATE = { pending: 'Aguardando a pessoa', expired: 'Link vencido', active: 'Ativo', blocked: 'Bloqueado' }
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : 'nunca entrou')
const btn = 'h-9 rounded-[8px] border border-[#2A2A2E] px-3 text-[12px] font-semibold text-[#ECE9E3] hover:border-[#D7141F] disabled:opacity-40'
const primary = 'h-10 rounded-[8px] bg-[#D7141F] px-4 text-[13px] font-bold text-white hover:bg-[#B5121B] disabled:opacity-40'

/** Acessos criados pelo ADM: cada pessoa tem o próprio workspace. */
export function AccessPanel({ ws, accesses, clients, flash }: { ws: string; accesses: SettingsAccess[]; clients: { id: string; name: string }[]; flash: (m: string) => void }) {
  const router = useRouter()
  const [editing, setEditing] = useState<SettingsAccess | 'new' | null>(null)
  const [secret, setSecret] = useState<{ title: string; note: string; value: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)

  async function run<T extends { ok: boolean; error?: string }>(fn: () => Promise<T>, done: (r: T) => void) {
    setBusy(true)
    try {
      const r = await fn()
      if (!r.ok) flash(r.error ?? 'Não consegui concluir.')
      else {
        done(r)
        router.refresh()
      }
    } catch {
      flash('Sem resposta do servidor. Tente de novo.')
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }
  const showLink = (value: string) => setSecret({ title: 'Link de acesso', note: 'Envie só para a pessoa. Vale 7 dias e funciona uma vez.', value })

  return (
    <>
    <section className="uc-fade-up mt-4 rounded-3xl border border-white/[0.08] bg-[#0C0C0E] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold text-[#F7F5F1]">Acessos com workspace próprio</h2>
          <p className="mt-1 max-w-[640px] text-[12px] text-[#85817C]">Cada pessoa entra em um workspace só dela. Só você (ADM) cria, bloqueia e muda o que ela vê.</p>
        </div>
        <button type="button" className={primary} onClick={() => setEditing('new')}>Novo acesso</button>
      </div>

      {accesses.length === 0 && <p className="mt-5 text-[13px] text-[#8E8A86]">Nenhum acesso criado ainda.</p>}
      <ul className="mt-4 list-none space-y-3 p-0">
        {accesses.map((a) => (
          <li key={a.id} className="rounded-2xl border border-white/[0.07] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-bold text-[#F7F5F1]">{a.label}</p>
                <p className="mt-0.5 break-all text-[12px] text-[#CFCBC4]">{a.email ?? 'E-mail ainda não criado'}</p>
                <p className="mt-1 text-[12px] text-[#8E8A86]">
                  Último acesso: {when(a.lastSignIn)} · {a.canEdit ? 'Ver e editar' : 'Só ver'} · {a.clients.length} {pl(a.clients.length, 'cliente')} {pl(a.clients.length, 'seu')}
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${a.state === 'active' ? 'bg-[#34D399]/12 text-[#6EE7B7]' : a.state === 'blocked' ? 'bg-[#D7141F]/15 text-[#FF8A90]' : 'bg-[#FBBF24]/12 text-[#FCD34D]'}`}>{STATE[a.state]}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busy} onClick={() => setEditing(a)}>Editar visualização</button>
              <a className={`${btn} inline-flex items-center no-underline hover:no-underline`} href={`/a/${a.slug}/visao-geral`}>Abrir workspace</a>
              {a.state !== 'blocked' && (
                <button type="button" className={btn} disabled={busy} onClick={() => run(() => newAccessLinkAction(ws, a.id), (r) => r.ok && showLink(r.link))}>
                  {a.email ? 'Link para trocar senha' : 'Gerar novo link'}
                </button>
              )}
              {a.email && a.state !== 'blocked' && (
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  onClick={() =>
                    confirm === `pw-${a.id}`
                      ? run(() => newAccessPasswordAction(ws, a.id), (r) => r.ok && setSecret({ title: 'Senha nova', note: 'Copie agora: ela aparece só uma vez. A senha antiga parou de valer.', value: r.password }))
                      : setConfirm(`pw-${a.id}`)
                  }
                >
                  {confirm === `pw-${a.id}` ? 'Confirmar: trocar a senha' : 'Gerar senha nova'}
                </button>
              )}
              <button
                type="button"
                className={`${btn} text-[#FF8A90]`}
                disabled={busy}
                onClick={() => (a.state === 'blocked' || confirm === `bl-${a.id}` ? run(() => setAccessBlockedAction(ws, a.id, a.state !== 'blocked'), () => flash(a.state === 'blocked' ? 'Acesso liberado.' : 'Acesso bloqueado.')) : setConfirm(`bl-${a.id}`))}
              >
                {a.state === 'blocked' ? 'Desbloquear' : confirm === `bl-${a.id}` ? 'Confirmar bloqueio' : 'Bloquear'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>

      {/* Janelas fora da seção animada: o efeito de entrada prenderia o "fixed" nela. */}
      {editing && (
        <AccessForm
          initial={editing === 'new' ? { label: '', canEdit: true, menus: GESTOR_MENUS, clients: [] } : editing}
          clients={clients}
          busy={busy}
          isNew={editing === 'new'}
          onClose={() => setEditing(null)}
          onSave={(f) =>
            editing === 'new'
              ? run(() => createAccessAction(ws, f), (r) => {
                  if (!r.ok) return
                  setEditing(null)
                  showLink(r.link)
                  if (r.warning) flash(r.warning)
                })
              : run(() => updateAccessAction(ws, editing.id, f), () => {
                  setEditing(null)
                  flash('Acesso atualizado.')
                })
          }
        />
      )}
      {secret && (
        <Modal title={secret.title} description={secret.note} onClose={() => setSecret(null)}>
          <input readOnly value={secret.value} aria-label={secret.title} onFocus={(e) => e.target.select()} className="h-10 w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 font-mono text-[12px] text-[#ECE9E3]" />
          <button type="button" className={`${primary} mt-3`} onClick={() => navigator.clipboard.writeText(secret.value).then(() => flash('Copiado.'), () => flash('Não consegui copiar. Selecione e copie.'))}>Copiar</button>
        </Modal>
      )}
    </>
  )
}

function AccessForm({ initial, clients, busy, isNew, onClose, onSave }: { initial: Form; clients: { id: string; name: string }[]; busy: boolean; isNew: boolean; onClose: () => void; onSave: (f: Form) => void }) {
  const [f, setF] = useState<Form>({ label: initial.label, canEdit: initial.canEdit, menus: initial.menus, clients: initial.clients })
  const [q, setQ] = useState('')
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k])
  const shown = clients.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))
  const legend = 'mb-2 text-[12px] font-bold text-[#CFCBC4]'
  return (
    <Modal title={isNew ? 'Novo acesso' : 'Editar visualização'} description="A pessoa recebe um workspace separado do seu." onClose={onClose} width="max-w-xl">
      <form
        className="max-h-[68vh] space-y-5 overflow-y-auto pr-1 text-[13px]"
        onSubmit={(e) => {
          e.preventDefault()
          onSave(f)
        }}
      >
        <label className="block">
          <span className={`${legend} block`}>Nome da pessoa ou empresa</span>
          <input required minLength={2} maxLength={80} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="h-10 w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 outline-none focus:border-[#D7141F]" />
        </label>
        <div className="rounded-[8px] border border-[#2A2A2E] p-3">
          <button type="button" className={btn} onClick={() => setF({ ...f, canEdit: true, menus: GESTOR_MENUS })}>Usar modelo Gestor</button>
          <p className="mt-2 text-[12px] text-[#8E8A86]">Dashboard, contas de anúncio, abastecimento PIX e relatórios, com o Facebook e o WhatsApp dele. Você entra no workspace dele por "Abrir workspace".</p>
        </div>
        <fieldset className="border-0 p-0">
          <legend className={legend}>O que ela pode fazer</legend>
          <label className="flex gap-2 py-1"><input type="radio" name="perm" checked={f.canEdit} onChange={() => setF({ ...f, canEdit: true })} /> Ver e editar (busca as contas do seu portfólio e escolhe as que cuida)</label>
          <label className="flex gap-2 py-1"><input type="radio" name="perm" checked={!f.canEdit} onChange={() => setF({ ...f, canEdit: false })} /> Só ver (apenas os clientes que você adicionar)</label>
        </fieldset>
        <fieldset className="border-0 p-0">
          <legend className={legend}>Menus que aparecem</legend>
          {ACCESS_MENUS.map((m) => (
            <label key={m.key} className="flex gap-2 py-1">
              <input type="checkbox" checked={m.key === 'visao-geral' || f.menus.includes(m.key)} disabled={m.key === 'visao-geral'} onChange={() => setF({ ...f, menus: flip(f.menus, m.key) })} /> {m.label}
            </label>
          ))}
        </fieldset>
        <fieldset className="border-0 p-0">
          <legend className={legend}>Seus clientes que ela também vê (opcional) · {f.clients.length}</legend>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente" aria-label="Buscar cliente" className="mb-2 h-9 w-full rounded-[8px] border border-[#2A2A2E] bg-[#0B0B0C] px-3 outline-none focus:border-[#D7141F]" />
          <div className="max-h-44 overflow-y-auto rounded-[8px] border border-[#222225] px-3 py-1">
            {shown.map((c) => (
              <label key={c.id} className="flex gap-2 py-1.5">
                <input type="checkbox" checked={f.clients.includes(c.id)} onChange={() => setF({ ...f, clients: flip(f.clients, c.id) })} /> {c.name}
              </label>
            ))}
            {shown.length === 0 && <p className="py-2 text-[#8E8A86]">Nenhum cliente encontrado.</p>}
          </div>
        </fieldset>
        <button type="submit" disabled={busy} className={primary}>{busy ? 'Salvando…' : isNew ? 'Criar e gerar link' : 'Salvar'}</button>
      </form>
    </Modal>
  )
}
