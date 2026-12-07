-- Leads dos anúncios: classificação A/B/C (porte + verba + prazo) no lugar de quente/morno.
-- A pontuação (0–9) é calculada no servidor (lib/leads/ad-leads.ts, classifyLead), nunca aceita do navegador.
alter table public.ad_leads drop constraint if exists ad_leads_level_check;
update public.ad_leads set level = case level when 'quente' then 'A' when 'morno' then 'B' else level end
 where level in ('quente', 'morno');
alter table public.ad_leads alter column level set default 'C';
alter table public.ad_leads add constraint ad_leads_level_check check (level in ('A', 'B', 'C'));
alter table public.ad_leads add column if not exists score smallint check (score between 0 and 9);
create index if not exists ad_leads_ws_level_idx on public.ad_leads (workspace_id, level, created_at desc);
