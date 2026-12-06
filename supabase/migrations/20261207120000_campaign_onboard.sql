-- ============================================================================
-- 20261207120000_campaign_onboard.sql — Onboard (menu no lugar de "Agenda"): campanhas Meta padronizadas
--
--   campaign_templates  estrutura salva (copiada de uma campanha existente ou criada do zero): objetivo,
--                       orçamento, público, posicionamentos, chamada — SEM ids de outra conta (público
--                       personalizado, pixel e página são escolhidos de novo em cada lançamento)
--   campaign_launches   cada campanha criada pelo Undercut: conta, cliente, ids na Meta e o que deu errado.
--                       Tudo nasce PAUSADO na Meta; ativar é um clique separado de quem pode editar.
--   storage campaign-media (privado)  criativos enviados (imagem/vídeo) — a Meta baixa por link assinado
--
-- authenticated só LÊ (owner/coordenador); toda escrita passa pelo servidor (service role) depois de validar papel.
-- Acessos que tinham o menu "agenda" passam a ter "onboard".
-- Aditiva. BACKUP antes de aplicar em produção.
-- ============================================================================

create table if not exists public.campaign_templates (
    id             uuid primary key default gen_random_uuid(),
    workspace_id   uuid not null references public.workspaces(id) on delete cascade,
    name           text not null check (char_length(name) between 1 and 120),
    kind           text not null check (kind in ('trafego', 'vendas', 'engajamento')),
    structure      jsonb not null,
    source         jsonb,
    created_by     uuid references auth.users(id) on delete set null,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    unique (workspace_id, id)
);
create index if not exists idx_campaign_templates_ws on public.campaign_templates (workspace_id, kind);

create table if not exists public.campaign_launches (
    id                  uuid primary key default gen_random_uuid(),
    workspace_id        uuid not null references public.workspaces(id) on delete cascade,
    ad_account_id       uuid not null,
    client_id           uuid,
    template_id         uuid,
    kind                text not null check (kind in ('trafego', 'vendas', 'engajamento')),
    name                text not null check (char_length(name) between 1 and 200),
    status              text not null default 'criando' check (status in ('criando', 'pausada', 'ativa', 'falhou')),
    daily_budget        numeric(10,2) not null check (daily_budget between 1 and 100000),
    meta_campaign_id    text,
    meta_adset_id       text,
    meta_ad_ids         text[] not null default '{}',
    request             jsonb not null default '{}',
    error               text,
    created_by          uuid references auth.users(id) on delete set null,
    activated_by        uuid references auth.users(id) on delete set null,
    activated_at        timestamptz,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    foreign key (workspace_id, ad_account_id) references public.ad_accounts (workspace_id, id) on delete cascade,
    foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id),
    foreign key (workspace_id, template_id) references public.campaign_templates (workspace_id, id) on delete set null (template_id)
);
create index if not exists idx_campaign_launches_ws on public.campaign_launches (workspace_id, created_at desc);

do $$
declare t text;
begin
    foreach t in array array['campaign_templates', 'campaign_launches'] loop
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

-- Criativos: privado, sem políticas para anon/authenticated (upload por link assinado gerado no servidor).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('campaign-media', 'campaign-media', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'])
on conflict (id) do nothing;

-- Menu "Agenda" virou "Onboard".
update public.workspace_accesses
   set menus = array_replace(menus, 'agenda', 'onboard')
 where 'agenda' = any (menus);
