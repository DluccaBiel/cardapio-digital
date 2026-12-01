-- ============================================================================
-- 20261201120000_funding_override_campaign_results.sql
--
--   funding_override   correção MANUAL de Pix/cartão feita no painel (Contas de anúncio ou
--                      Visão geral). A sincronização com a Meta nunca escreve nesta coluna;
--                      null = usar o que a Meta informa (funding_kind).
--   campaign_results   resultados do mês POR CAMPANHA, conforme o objetivo (vendas, conversas,
--                      visitas ao perfil, tráfego, engajamento…) — preenchido pela sincronização.
--
-- Aditiva: só colunas novas (RLS da tabela já vale). BACKUP antes de aplicar em produção.
-- ============================================================================

alter table public.ad_accounts add column if not exists funding_override text;
alter table public.ad_accounts add column if not exists campaign_results jsonb not null default '[]'::jsonb;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'ad_accounts_funding_override_check') then
        alter table public.ad_accounts
            add constraint ad_accounts_funding_override_check check (funding_override is null or funding_override in ('pix', 'card'));
    end if;
    if not exists (select 1 from pg_constraint where conname = 'ad_accounts_campaign_results_array') then
        alter table public.ad_accounts
            add constraint ad_accounts_campaign_results_array check (jsonb_typeof(campaign_results) = 'array');
    end if;
end $$;

comment on column public.ad_accounts.funding_override is 'Correção manual de Pix/cartão (null = usar funding_kind da Meta). A sincronização não altera.';
comment on column public.ad_accounts.campaign_results is 'Resultados do mês por campanha conforme o objetivo (lib/reports/campaign-results.ts).';
