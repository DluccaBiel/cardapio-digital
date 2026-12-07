-- ============================================================================
-- Leads dos anúncios (LP de saúde → menu Prospecção, aba "Leads dos anúncios").
--
-- Cada envio do formulário da LP vira uma linha aqui e uma ficha no grupo de WhatsApp da equipe.
-- Separado de prospect_leads de propósito: o radar e o robô do SDR leem prospect_leads e NÃO podem
-- mandar fichas/mensagens sozinhos para quem veio do anúncio.
--
-- Escrita da LP: só service role (rota /api/lp/lead). Painel: lê e muda o status (dono, coordenador, editor).
-- Aditiva: só cria tabela. RLS ligado.
-- ============================================================================

create table if not exists public.ad_leads (
    id              uuid primary key default gen_random_uuid(),
    workspace_id    uuid not null references public.workspaces(id) on delete cascade,
    name            text not null check (char_length(name) between 2 and 120),   -- [PII/LGPD]
    phone           text not null check (phone ~ '^\d{10,13}$'),                  -- [PII/LGPD] só dígitos
    clinic          text check (char_length(clinic) <= 160),
    city            text check (char_length(city) <= 120),
    procedure       text check (char_length(procedure) <= 120),
    revenue         text check (char_length(revenue) <= 60),
    budget          text check (char_length(budget) <= 60),
    timeline        text check (char_length(timeline) <= 60),
    level           text not null default 'morno' check (level in ('quente', 'morno')),
    page            text check (char_length(page) <= 60),
    utm             jsonb not null default '{}'::jsonb,                            -- origem (utm_*, fbclid, gclid)
    status          text not null default 'novo'
                    check (status in ('novo', 'em_contato', 'reuniao', 'cliente', 'descartado')),
    notified_at     timestamptz,                                                  -- ficha entregue no grupo
    notify_error    text check (char_length(notify_error) <= 300),               -- motivo, sem dados pessoais
    contacted_at    timestamptz,
    contacted_by    uuid references auth.users(id) on delete set null,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);
comment on table public.ad_leads is 'Leads que chegaram pelos anúncios/LP. Escrita da LP só por service role; equipe muda o status.';

create index if not exists ad_leads_ws_created_idx on public.ad_leads (workspace_id, created_at desc);
create index if not exists ad_leads_ws_phone_idx on public.ad_leads (workspace_id, phone, created_at desc);

create or replace function public.ad_leads_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists ad_leads_touch on public.ad_leads;
create trigger ad_leads_touch before update on public.ad_leads for each row execute function public.ad_leads_touch();

alter table public.ad_leads enable row level security;
revoke all on public.ad_leads from anon, authenticated;
grant select on public.ad_leads to authenticated;
grant update (status, contacted_at, contacted_by) on public.ad_leads to authenticated;
grant all on public.ad_leads to service_role;

drop policy if exists ad_leads_select on public.ad_leads;
create policy ad_leads_select on public.ad_leads for select to authenticated
    using (public.has_workspace_role(workspace_id, array['owner', 'coordenador', 'editor']::member_role[]));

drop policy if exists ad_leads_update on public.ad_leads;
create policy ad_leads_update on public.ad_leads for update to authenticated
    using (public.has_workspace_role(workspace_id, array['owner', 'coordenador', 'editor']::member_role[]))
    with check (public.has_workspace_role(workspace_id, array['owner', 'coordenador', 'editor']::member_role[]));
