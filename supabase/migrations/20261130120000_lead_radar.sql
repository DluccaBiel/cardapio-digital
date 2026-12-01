-- Radar de leads (prospecção de clínicas odontológicas por e-mail ao dono).
-- Configuração PRÓPRIA, separada da prospecção do SDR (prospect_enabled liga o robô de WhatsApp,
-- que mandaria mensagens sozinho — o radar NUNCA fala com o lead: só envia a ficha para o seu e-mail).
-- Aditiva e idempotente; sdr_settings já tem RLS (0002/20261120120000) — nada muda nas políticas.

alter table public.sdr_settings add column if not exists radar_enabled     boolean  not null default false;
alter table public.sdr_settings add column if not exists radar_days        smallint[] not null default '{1,2,3,4,5}';
alter table public.sdr_settings add column if not exists radar_start       time     not null default '10:00';
alter table public.sdr_settings add column if not exists radar_end         time     not null default '18:00';
alter table public.sdr_settings add column if not exists radar_daily_limit integer  not null default 30;
alter table public.sdr_settings add column if not exists radar_regions     jsonb    not null default '[]'::jsonb;  -- [{city, uf}]
alter table public.sdr_settings add column if not exists radar_state       jsonb    not null default '{}'::jsonb;  -- {searched: {"cidade|UF": iso}}

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sdr_settings_radar_days_check') then
    alter table public.sdr_settings add constraint sdr_settings_radar_days_check
      check (cardinality(radar_days) between 1 and 7 and radar_days <@ array[0,1,2,3,4,5,6]::smallint[]);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sdr_settings_radar_window_check') then
    alter table public.sdr_settings add constraint sdr_settings_radar_window_check check (radar_end > radar_start);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sdr_settings_radar_limit_check') then
    alter table public.sdr_settings add constraint sdr_settings_radar_limit_check check (radar_daily_limit between 1 and 50);
  end if;
end $$;

-- Fila do radar: próximo lead novo por workspace/categoria.
create index if not exists idx_prospect_leads_radar on public.prospect_leads (workspace_id, niche, status, score desc, found_at);

comment on column public.sdr_settings.radar_enabled is 'Radar de leads: envia ao dono, por e-mail, uma ficha (BANT + aberturas) por vez na janela radar_start–radar_end. Nunca contata o lead.';
