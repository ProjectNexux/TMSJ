-- 60_agregats_volume.sql — agrégats SQL pour les écrans qui chargeaient des
-- listes entières (constaté en simulation « grosse messagerie » : 6 000 tournées
-- et 18 000 missions ⇒ pages en erreur, et sur Supabase hébergé des totaux
-- silencieusement faux au-delà de 1 000 lignes).
-- Idempotent, rejouable sur Supabase Postgres 15+.

-- 1. Chauffeurs ayant conduit un poids lourd sur une fenêtre : sert à choisir
--    les règles de temps de conduite (CE 561/2006 au lieu du code du travail).
--    Le PTAC est saisi en tonnes ou en kilos selon les fiches : on gère les deux.
create or replace function public.heavy_drivers(
  p_workspace text,
  p_from text,
  p_to_exclusive text
)
returns table (driver_id text)
language sql
stable
security invoker
set search_path = public
as $$
  select distinct t.driver_id
  from tournees t
  join vehicles v on v.id = t.vehicle_id
  where t.workspace = p_workspace
    and t.driver_id is not null
    and t.status in ('En cours', 'Terminee')
    and t.scheduled_date >= p_from
    and t.scheduled_date < p_to_exclusive
    and v.ptac is not null
    and (case when v.ptac >= 100 then v.ptac > 3500 else v.ptac > 3.5 end)
$$;

-- 2. Chiffre d'affaires et nombre de missions par client (écran Clients).
create or replace function public.client_mission_totals(p_workspace text)
returns table (client_id text, missions_count bigint, revenue numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select m.client_id, count(*)::bigint, coalesce(sum(m.price), 0)
  from missions m
  where m.workspace = p_workspace
    and m.client_id is not null
    and m.status <> 'Annulee'
  group by m.client_id
$$;

-- Droits : seules les fonctions appelées par le serveur (clé secrète) sont exécutables.
do $$
declare r text;
begin
  foreach r in array array['heavy_drivers(text,text,text)', 'client_mission_totals(text)'] loop
    execute format('revoke execute on function public.%s from public', r);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function public.%s from anon', r);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke execute on function public.%s from authenticated', r);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- 3. Activité tournées par chauffeur sur un mois (écran Social) : agrégée en
--    base, sinon un mois d'une grosse messagerie charge des milliers de lignes.
create or replace function public.driver_tournee_activity(
  p_workspace text,
  p_period text,
  p_company text default null,
  p_daily_contract_hours numeric default 7
)
returns table (
  driver_id text,
  driver_name text,
  site_name text,
  tournees bigint,
  days bigint,
  km numeric,
  hours numeric,
  overtime_estimate numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    t.driver_id,
    coalesce(e.first_name || ' ' || e.last_name, ''),
    coalesce(s.name, ''),
    count(*)::bigint,
    count(distinct t.scheduled_date)::bigint,
    coalesce(sum(coalesce(t.km_real, t.km_estimated, 0)), 0),
    coalesce(sum(coalesce(t.hours_estimated, 0)), 0),
    coalesce(sum(greatest(0, coalesce(t.hours_estimated, 0) - p_daily_contract_hours)), 0)
  from tournees t
  left join employees e on e.id = t.driver_id
  left join sites s on s.id = e.site_id
  where t.workspace = p_workspace
    and t.status = 'Terminee'
    and t.driver_id is not null
    and t.scheduled_date >= p_period || '-01'
    and t.scheduled_date < to_char((to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month'), 'YYYY-MM-DD')
    and (p_company is null or t.company_id = p_company)
  group by t.driver_id, e.first_name, e.last_name, s.name
$$;

do $$
begin
  revoke execute on function public.driver_tournee_activity(text,text,text,numeric) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.driver_tournee_activity(text,text,text,numeric) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.driver_tournee_activity(text,text,text,numeric) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.driver_tournee_activity(text,text,text,numeric) to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';
