-- ============================================================================
-- 20261202120000_accesses_and_panels.sql — acessos criados pelo ADM + painel do cliente por link
--
--   workspace_accesses   um workspace próprio por pessoa, criado pelo ADM (owner do workspace pai).
--                        Guarda só o HASH do link (criar acesso / trocar senha). Nunca a senha.
--   client_shares /      clientes do ADM copiados para o workspace da pessoa. A conta de anúncio
--   account_shares       copiada usa a conexão da Meta do ADM — só o servidor resolve o token.
--   client_panel_links   link público do painel do cliente (pode ser cancelado).
--
-- Todas as tabelas: RLS ligada, SEM acesso para anon/authenticated (só service role, depois de validar
-- sessão + papel no servidor). Assim a pessoa não altera as próprias permissões nem empresta contas a si mesma.
-- Aditiva. BACKUP antes de aplicar em produção.
-- ============================================================================

create table if not exists public.workspace_accesses (
    id                   uuid primary key default gen_random_uuid(),
    parent_workspace_id  uuid not null references public.workspaces(id) on delete cascade,
    workspace_id         uuid not null unique references public.workspaces(id) on delete cascade,
    label                text not null check (char_length(label) between 2 and 80),
    can_edit             boolean not null default false,
    menus                text[] not null default '{visao-geral}',
    token_hash           text unique,
    token_expires_at     timestamptz,
    user_id              uuid references auth.users(id) on delete set null,
    blocked_at           timestamptz,
    created_by           uuid references auth.users(id) on delete set null,
    created_at           timestamptz not null default now(),
    constraint workspace_accesses_not_self check (parent_workspace_id <> workspace_id)
);
create index if not exists idx_workspace_accesses_parent on public.workspace_accesses (parent_workspace_id, created_at desc);
create index if not exists idx_workspace_accesses_user on public.workspace_accesses (user_id);

create table if not exists public.client_shares (
    workspace_id         uuid not null,
    client_id            uuid not null,
    source_workspace_id  uuid not null,
    source_client_id     uuid not null,
    created_at           timestamptz not null default now(),
    primary key (workspace_id, client_id),
    unique (workspace_id, source_client_id),
    foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
    foreign key (source_workspace_id, source_client_id) references public.clients (workspace_id, id) on delete cascade
);
create index if not exists idx_client_shares_source on public.client_shares (source_workspace_id, source_client_id);

create table if not exists public.account_shares (
    workspace_id         uuid not null,
    ad_account_id        uuid not null,
    source_workspace_id  uuid not null,
    source_account_id    uuid not null,
    created_at           timestamptz not null default now(),
    primary key (workspace_id, ad_account_id),
    foreign key (workspace_id, ad_account_id) references public.ad_accounts (workspace_id, id) on delete cascade,
    foreign key (source_workspace_id, source_account_id) references public.ad_accounts (workspace_id, id) on delete cascade
);
create index if not exists idx_account_shares_source on public.account_shares (source_workspace_id, source_account_id);

create table if not exists public.client_panel_links (
    id            uuid primary key default gen_random_uuid(),
    workspace_id  uuid not null,
    client_id     uuid not null,
    revoked_at    timestamptz,
    created_by    uuid references auth.users(id) on delete set null,
    created_at    timestamptz not null default now(),
    foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create unique index if not exists uq_client_panel_links_active on public.client_panel_links (workspace_id, client_id) where revoked_at is null;

do $$
declare t text;
begin
    foreach t in array array['workspace_accesses', 'client_shares', 'account_shares', 'client_panel_links'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon, authenticated', t);
        execute format('grant all on public.%I to service_role', t);
        execute format('drop policy if exists %I on public.%I', t || '_deny', t);
        execute format('create policy %I on public.%I for all to authenticated using (false) with check (false)', t || '_deny', t);
    end loop;
end $$;

-- Workspace de acesso: só o ADM (owner) mexe em membros. Para os demais workspaces nada muda.
create or replace function public.is_managed_workspace(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.workspace_accesses where workspace_id = ws);
$$;
revoke all on function public.is_managed_workspace(uuid) from public, anon;
grant execute on function public.is_managed_workspace(uuid) to authenticated, service_role;

drop policy if exists members_managed_insert on public.members;
create policy members_managed_insert on public.members as restrictive for insert to authenticated
    with check (not public.is_managed_workspace(workspace_id) or public.has_workspace_role(workspace_id, array['owner']::member_role[]));
drop policy if exists members_managed_update on public.members;
create policy members_managed_update on public.members as restrictive for update to authenticated
    using (not public.is_managed_workspace(workspace_id) or public.has_workspace_role(workspace_id, array['owner']::member_role[]))
    with check (not public.is_managed_workspace(workspace_id) or public.has_workspace_role(workspace_id, array['owner']::member_role[]));
drop policy if exists members_managed_delete on public.members;
create policy members_managed_delete on public.members as restrictive for delete to authenticated
    using (not public.is_managed_workspace(workspace_id) or public.has_workspace_role(workspace_id, array['owner']::member_role[]));
