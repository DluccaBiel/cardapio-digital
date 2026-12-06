-- ============================================================================
-- 20261206120000_pix_rule_days.sql — Abastecimento PIX: pedido automático em dias da semana
--
--   pix_rules.daily_days  dias do pedido automático (0 = domingo … 6 = sábado); null = todos os dias
--
-- Aditiva (coluna nula). RLS/grants da tabela continuam os mesmos (authenticated só lê; escrita pelo servidor).
-- BACKUP antes de aplicar em produção.
-- ============================================================================

alter table public.pix_rules add column if not exists daily_days smallint[]
    check (daily_days is null or (cardinality(daily_days) between 1 and 7 and daily_days <@ array[0,1,2,3,4,5,6]::smallint[]));
