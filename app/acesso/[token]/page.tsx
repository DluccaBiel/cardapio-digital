import { hashInviteToken, isInviteToken } from '../../../lib/invites'
import { createAdminClient } from '../../../lib/supabaseAdmin'
import { AccessForm } from './AccessForm'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Undercut — Acesso', robots: { index: false, follow: false }, referrer: 'no-referrer' as const }

export default async function AccessPage({ params }: { params: { token: string } }) {
  const { data: access } = isInviteToken(params.token)
    ? await createAdminClient()
        .from('workspace_accesses')
        .select('label, user_id')
        .eq('token_hash', hashInviteToken(params.token))
        .is('blocked_at', null)
        .gt('token_expires_at', new Date().toISOString())
        .maybeSingle()
    : { data: null }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#070708] px-4 py-10 text-[#F2F0EC]">
      <div className="w-full max-w-md rounded-[8px] border border-[#232326] bg-[#161618] p-8 shadow-2xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/undercut-mark.svg" alt="Undercut" width={64} height={64} className="mx-auto mb-4" />
        {access ? (
          <>
            <h1 className="text-center text-2xl font-extrabold tracking-tight">{access.user_id ? 'Criar nova senha' : 'Criar seu acesso'}</h1>
            <p className="mt-1 text-center text-sm text-[#9A9590]">
              {access.user_id ? 'Escolha a nova senha de' : 'Escolha seu e-mail e sua senha para'} <b className="text-[#F2F0EC]">{access.label}</b>.
            </p>
            <AccessForm token={params.token} reset={Boolean(access.user_id)} />
          </>
        ) : (
          <>
            <h1 className="text-center text-xl font-extrabold tracking-tight">Link indisponível</h1>
            <p className="mt-3 text-center text-sm text-[#9A9590]">Este link já foi usado, cancelado ou venceu. Peça um novo ao responsável.</p>
          </>
        )}
      </div>
    </main>
  )
}
