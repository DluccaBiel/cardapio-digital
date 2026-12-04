-- ============================================================================
-- 20261203190000_pix_topups.sql — Abastecimento PIX
--
--   pix_config  mensagem e grupo de teste do workspace
--   pix_rules   regra por conta (valor fixo, dias de saldo, abastecimento diário)
--   pix_topups  cada abastecimento: conta, cliente e grupo CONGELADOS na criação; conferidos de novo no envio
--
-- Dinheiro real: authenticated só LÊ (owner/coordenador). Toda escrita passa pelo servidor (service role),
-- depois de validar sessão + papel. Um abastecimento aberto por conta; um código Pix nunca é usado duas vezes.
-- Aditiva. BACKUP antes de aplicar em produção.
-- ============================================================================

create table if not exists public.pix_config (
    workspace_id     uuid primary key references public.workspaces(id) on delete cascade,
    message          text not null default '{saudacao} Time, segue nosso abastecimento de PIX 🚀' check (char_length(message) between 1 and 1000),
    test_group_jid   text check (test_group_jid is null or test_group_jid ~ '^[0-9-]+@g\.us$'),
    updated_at       timestamptz not null default now()
);

create table if not exists public.pix_rules (
    workspace_id   uuid not null,
    ad_account_id  uuid not null,
    active         boolean not null default true,
    fixed_amount   numeric(10,2) check (fixed_amount is null or fixed_amount between 1 and 20000),
    target_days    smallint not null default 7 check (target_days between 1 and 60),
    low_days       smallint not null default 3 check (low_days between 0 and 30),
    daily_enabled  boolean not null default false,
    daily_amount   numeric(10,2) check (daily_amount is null or daily_amount between 1 and 20000),
    updated_at     timestamptz not null default now(),
    primary key (workspace_id, ad_account_id),
    foreign key (workspace_id, ad_account_id) references public.ad_accounts (workspace_id, id) on delete cascade,
    check (not daily_enabled or daily_amount is not null)
);

create table if not exists public.pix_topups (
    id                   uuid primary key default gen_random_uuid(),
    workspace_id         uuid not null references public.workspaces(id) on delete cascade,
    ad_account_id        uuid not null,
    client_id            uuid not null,
    external_account_id  text not null,
    account_name         text not null,
    client_name          text not null,
    group_jid            text not null check (group_jid ~ '^[0-9-]+@g\.us$'),
    group_name           text not null default '',
    amount               numeric(10,2) not null check (amount between 1 and 20000),
    origin               text not null default 'saldo' check (origin in ('saldo', 'diario', 'manual')),
    day                  date not null,
    status               text not null default 'aguardando_pix'
                         check (status in ('aguardando_pix', 'recebido', 'agendado', 'enviando', 'enviado', 'falhou', 'cancelado')),
    pix_code             text check (pix_code is null or char_length(pix_code) between 50 and 600),
    pix_hash             text,
    captured_at          timestamptz,
    captured_via         text check (captured_via is null or captured_via in ('extensao', 'colado')),
    expires_at           timestamptz,
    approved_by          uuid references auth.users(id) on delete set null,
    approved_at          timestamptz,
    sent_at              timestamptz,
    error                text,
    created_by           uuid references auth.users(id) on delete set null,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now(),
    foreign key (workspace_id, ad_account_id) references public.ad_accounts (workspace_id, id) on delete cascade,
    foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
    check (status in ('aguardando_pix', 'cancelado') or pix_code is not null)
);
create unique index if not exists uq_pix_topups_open on public.pix_topups (workspace_id, ad_account_id)
    where status in ('aguardando_pix', 'recebido', 'agendado', 'enviando');
create unique index if not exists uq_pix_topups_hash on public.pix_topups (pix_hash) where pix_hash is not null;
create unique index if not exists uq_pix_topups_daily on public.pix_topups (workspace_id, ad_account_id, day) where origin = 'diario';
create index if not exists idx_pix_topups_ws on public.pix_topups (workspace_id, status, created_at desc);

do $$
declare t text;
begin
    foreach t in array array['pix_config', 'pix_rules', 'pix_topups'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon, authenticated', t);
        execute format('grant select on public.%I to authenticated', t);
        execute format('grant all on public.%I to service_role', t);
        execute format('drop policy if exists %I on public.%I', t || '_select', t);
        execute format('create policy %I on public.%I for select to authenticated using (public.has_workspace_role(workspace_id, array[''owner'',''coordenador'']::member_role[]))', t || '_select', t);
        execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$s', t);
        execute format('create trigger trg_%1$s_updated_at before update on public.%1$s for each row execute function public.set_updated_at()', t);
    end loop;
end $$;

insert into public.extensions (slug, name, description, homepage_url)
values ('undercut-pix', 'Undercut · Abastecimento PIX', 'Lê o Pix gerado na tela de pagamento da Meta e envia ao Undercut para conferência.', 'https://undercuthub.vercel.app')
on conflict (slug) do nothing;
