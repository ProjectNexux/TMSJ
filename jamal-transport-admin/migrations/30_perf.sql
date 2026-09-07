-- 30_perf.sql — performance et agrégations SQL (agent C).
-- Idempotent, Supabase Postgres 15+.
--
-- Pourquoi : Supabase tronque SILENCIEUSEMENT toute requête sans limite à
-- 1 000 lignes (max_rows). Les KPI qui « chargeaient tout puis sommaient en
-- JS » devenaient faux dès 1 000 tournées. Les totaux sont donc calculés ici,
-- en SQL, et l'app ne charge plus que des listes fenêtrées.

-- ── Colonnes attendues par les fonctions (posées aussi par l'agent B, 20_*) ─
-- `add column if not exists` : sans effet si la migration B est déjà passée.
alter table public.tournees add column if not exists billing_mode text not null default 'forfait';
alter table public.tournees add column if not exists km_real numeric(10,2);
alter table public.invoices add column if not exists kind text not null default 'facture';

-- ── Index ────────────────────────────────────────────────────────────────────
create index if not exists tournees_ws_date_idx on public.tournees (workspace, scheduled_date);
create index if not exists tournees_ws_company_date_idx on public.tournees (workspace, company_id, scheduled_date);
create index if not exists tournees_ws_driver_date_idx on public.tournees (workspace, driver_id, scheduled_date);
create index if not exists tournees_ws_status_unbilled_idx on public.tournees (workspace, status) where billed_invoice_id is null;
create index if not exists missions_ws_tournee_idx on public.missions (workspace, tournee_id);
create index if not exists missions_ws_date_idx on public.missions (workspace, scheduled_date);
create index if not exists missions_ws_client_idx on public.missions (workspace, client_id);
create index if not exists missions_ws_status_billing_idx on public.missions (workspace, status, billing_status);
create index if not exists invoice_lines_invoice_idx on public.invoice_lines (invoice_id);
create index if not exists invoices_ws_status_due_idx on public.invoices (workspace, status, due_date);
create index if not exists invoices_ws_company_issue_idx on public.invoices (workspace, company_id, issue_date);
create index if not exists delivery_events_mission_created_idx on public.delivery_events (mission_id, created_at);
create index if not exists employees_auth_user_idx on public.employees (auth_user_id);
create index if not exists employees_ws_company_site_idx on public.employees (workspace, company_id, site_id);
create index if not exists audit_log_ws_created_idx on public.audit_log (workspace, created_at desc);
create index if not exists ledger_entries_ws_company_period_idx on public.ledger_entries (workspace, company_id, period);
create index if not exists driver_positions_ws_emp_recorded_idx on public.driver_positions (workspace, employee_id, recorded_at desc);
create index if not exists employee_documents_ws_employee_idx on public.employee_documents (workspace, employee_id);
create index if not exists employee_documents_ws_expires_idx on public.employee_documents (workspace, expires_on);
create index if not exists driver_activities_ws_emp_started_idx on public.driver_activities (workspace, employee_id, started_at);
create index if not exists notification_reads_ws_user_key_idx on public.notification_reads (workspace, user_email, alert_key);
create index if not exists cash_transactions_ws_date_idx on public.cash_transactions (workspace, date);
create index if not exists payroll_variables_ws_period_idx on public.payroll_variables (workspace, period);
-- Tables du portail chauffeur : présentes sur la base réelle, guardées par
-- prudence (une base partielle ne doit pas faire échouer la migration).
do $$
begin
  if to_regclass('public.vehicle_checks') is not null then
    create index if not exists vehicle_checks_tournee_idx on public.vehicle_checks (tournee_id);
  end if;
  if to_regclass('public.fuel_entries') is not null then
    create index if not exists fuel_entries_tournee_idx on public.fuel_entries (tournee_id);
  end if;
end $$;

-- ── Agrégations ──────────────────────────────────────────────────────────────
-- Toutes `stable`, `security invoker` : appelées avec la clé service depuis le
-- serveur, le périmètre (société / site) est passé en paramètre par l'app.

-- Totaux du grand livre par société, type (Recette / Depense) et statut.
-- p_period null = toutes périodes.
drop function if exists public.ledger_totals(text, text, text, text);
create function public.ledger_totals(ws text, p_company text default null, p_site text default null, p_period text default null)
returns table (company_id text, type text, status text, total numeric)
language sql stable security invoker as $$
  select l.company_id, l.type, l.status, coalesce(sum(l.amount), 0)
  from public.ledger_entries l
  where l.workspace = ws
    and (p_company is null or l.company_id = p_company)
    and (p_site is null or l.site_id = p_site)
    and (p_period is null or l.period = p_period)
  group by 1, 2, 3
$$;

-- Rentabilité PAR TOURNÉE — jumeau SQL de lib/tournees.ts (tourneeRevenue,
-- dailyDriverCost, tourneeVehicleCost, computeProfitability). Toute évolution
-- de la formule JS doit être reportée ici (le test flows5_c.js compare les
-- deux). Vue `security_invoker` : la RLS des tables s'applique au lecteur.
--   • revenue : forfait + km estimés × taux, ou somme des missions livrées si
--     billing_mode = 'missions' ; + surcharge gazole + autres recettes.
--   • driver_cost : override, sinon salaire chargé / 22 jours ouvrés.
--   • vehicle_cost : override, sinon fixe mensuel / 22 + coût km (km réels
--     dès qu'ils existent) dont la part carburant (fuel_share_pct, 60 % par
--     défaut) est remplacée par le plein réel déclaré (fuel_cost_override).
drop view if exists public.tournee_profit_v;
create view public.tournee_profit_v with (security_invoker = true) as
select
  t.id, t.workspace, t.company_id, t.site_id, t.contractor_id, t.client_id, t.driver_id, t.vehicle_id,
  t.scheduled_date, t.status, t.billed_invoice_id,
  greatest(coalesce(t.km_real, t.km_estimated, 0), 0) as km,
  coalesce(t.hours_estimated, 0) as hours,
  (case when t.billing_mode = 'missions'
     then (select coalesce(sum(m.price), 0) from public.missions m where m.tournee_id = t.id and m.status = 'Livree')
     else coalesce(t.revenue_flat, 0) + coalesce(t.km_estimated, 0) * coalesce(t.revenue_km_rate, 0) end)
  + coalesce(t.surcharge_fuel, 0) + coalesce(t.other_revenue, 0) as revenue,
  coalesce(t.driver_cost_override,
    case when coalesce(e.monthly_gross_salary, 0) = 0 then 0
         else e.monthly_gross_salary * (1 + coalesce(e.employer_charges_pct, 42) / 100) / 22 end) as driver_cost,
  coalesce(t.vehicle_cost_override,
    case when v.id is null then 0
         else coalesce(v.monthly_cost, 0) / 22
            + coalesce(v.cost_per_km, 0) * greatest(coalesce(t.km_real, t.km_estimated, 0), 0)
              * (1 - least(100, greatest(0, coalesce(v.fuel_share_pct, 60))) / 100)
            + coalesce(t.fuel_cost_override,
                coalesce(v.cost_per_km, 0) * greatest(coalesce(t.km_real, t.km_estimated, 0), 0)
                * least(100, greatest(0, coalesce(v.fuel_share_pct, 60))) / 100) end) as vehicle_cost,
  coalesce(t.toll_cost, 0) as toll_cost,
  coalesce(t.subcontractor_cost, 0) as subcontractor_cost,
  coalesce(t.misc_cost, 0) as misc_cost
from public.tournees t
left join public.employees e on e.id = t.driver_id
left join public.vehicles v on v.id = t.vehicle_id;

-- Activité tournées + missions agrégée sur une fenêtre de dates (bornes
-- incluses, yyyy-mm-dd), par société et mois, et selon p_group :
--   'site'    → (site_id, contractor_id) + compteurs de missions
--   'client'  → group_key = client_id
--   'driver'  → group_key = driver_id, contractor_id renseigné (sous-traitance)
--   'vehicle' → group_key = vehicle_id
-- CA et coûts : seules les tournées Terminees (même base que la
-- préfacturation et que le tableau de bord). km / hours : idem.
-- unbilled_* : Terminees non facturées avec client ; no_client_* : Terminees
-- sans client ni sous-traitant (CA non facturable).
-- Il n'existe pas de créneau de livraison (delivery_window_end n'est pas
-- alimenté) : la « ponctualité » n'est pas mesurable, l'app affiche un TAUX DE
-- RÉALISATION (missions livrées / non annulées).
drop function if exists public.tournee_stats(text, text, text, text, text);
drop function if exists public.tournee_stats(text, text, text, text, text, text);
create function public.tournee_stats(ws text, p_from text, p_to text, p_company text default null, p_site text default null, p_group text default 'site')
returns table (
  company_id text,
  site_id text,
  contractor_id text,
  group_key text,
  month text,
  tournees bigint,
  planned bigint,
  running bigint,
  done bigint,
  cancelled bigint,
  km numeric,
  hours numeric,
  revenue numeric,
  cost numeric,
  driver_cost numeric,
  vehicle_cost numeric,
  toll_cost numeric,
  subcontractor_cost numeric,
  misc_cost numeric,
  unbilled bigint,
  unbilled_revenue numeric,
  no_client bigint,
  no_client_revenue numeric,
  missions_total bigint,
  missions_delivered bigint,
  missions_failed bigint,
  standalone_revenue numeric
)
language sql stable security invoker as $$
  with t as (
    select p.company_id,
      case when p_group = 'site' then p.site_id end as site_id,
      case when p_group in ('site', 'driver') then p.contractor_id end as contractor_id,
      case p_group when 'client' then p.client_id when 'driver' then p.driver_id when 'vehicle' then p.vehicle_id end as group_key,
      left(p.scheduled_date, 7) as month,
      count(*) as tournees,
      count(*) filter (where p.status = 'Planifiee') as planned,
      count(*) filter (where p.status = 'En cours') as running,
      count(*) filter (where p.status = 'Terminee') as done,
      count(*) filter (where p.status = 'Annulee') as cancelled,
      coalesce(sum(p.km) filter (where p.status = 'Terminee'), 0) as km,
      coalesce(sum(p.hours) filter (where p.status = 'Terminee'), 0) as hours,
      coalesce(sum(p.revenue) filter (where p.status = 'Terminee'), 0) as revenue,
      coalesce(sum(p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost) filter (where p.status = 'Terminee'), 0) as cost,
      coalesce(sum(p.driver_cost) filter (where p.status = 'Terminee'), 0) as driver_cost,
      coalesce(sum(p.vehicle_cost) filter (where p.status = 'Terminee'), 0) as vehicle_cost,
      coalesce(sum(p.toll_cost) filter (where p.status = 'Terminee'), 0) as toll_cost,
      coalesce(sum(p.subcontractor_cost) filter (where p.status = 'Terminee'), 0) as subcontractor_cost,
      coalesce(sum(p.misc_cost) filter (where p.status = 'Terminee'), 0) as misc_cost,
      count(*) filter (where p.status = 'Terminee' and p.billed_invoice_id is null and p.client_id is not null) as unbilled,
      coalesce(sum(p.revenue) filter (where p.status = 'Terminee' and p.billed_invoice_id is null and p.client_id is not null), 0) as unbilled_revenue,
      count(*) filter (where p.status = 'Terminee' and p.client_id is null and p.contractor_id is null) as no_client,
      coalesce(sum(p.revenue) filter (where p.status = 'Terminee' and p.client_id is null and p.contractor_id is null), 0) as no_client_revenue
    from public.tournee_profit_v p
    where p.workspace = ws
      and p.scheduled_date >= p_from and p.scheduled_date <= p_to
      and (p_company is null or p.company_id = p_company)
      and (p_site is null or p.site_id = p_site)
    group by 1, 2, 3, 4, 5
  ), m as (
    select m.company_id, m.site_id, tt.contractor_id, left(m.scheduled_date, 7) as month,
      count(*) filter (where m.status <> 'Annulee') as missions_total,
      count(*) filter (where m.status = 'Livree') as missions_delivered,
      count(*) filter (where m.status = 'Echec') as missions_failed,
      coalesce(sum(case when m.tournee_id is null and m.status = 'Livree' then m.price else 0 end), 0) as standalone_revenue
    from public.missions m
    left join public.tournees tt on tt.id = m.tournee_id
    where p_group = 'site'
      and m.workspace = ws
      and m.scheduled_date >= p_from and m.scheduled_date <= p_to
      and (p_company is null or m.company_id = p_company)
      and (p_site is null or m.site_id = p_site)
    group by 1, 2, 3, 4
  )
  select
    coalesce(t.company_id, m.company_id),
    coalesce(t.site_id, m.site_id),
    coalesce(t.contractor_id, m.contractor_id),
    t.group_key,
    coalesce(t.month, m.month),
    coalesce(t.tournees, 0), coalesce(t.planned, 0), coalesce(t.running, 0), coalesce(t.done, 0), coalesce(t.cancelled, 0),
    coalesce(t.km, 0), coalesce(t.hours, 0), coalesce(t.revenue, 0), coalesce(t.cost, 0),
    coalesce(t.driver_cost, 0), coalesce(t.vehicle_cost, 0), coalesce(t.toll_cost, 0), coalesce(t.subcontractor_cost, 0), coalesce(t.misc_cost, 0),
    coalesce(t.unbilled, 0), coalesce(t.unbilled_revenue, 0), coalesce(t.no_client, 0), coalesce(t.no_client_revenue, 0),
    coalesce(m.missions_total, 0), coalesce(m.missions_delivered, 0), coalesce(m.missions_failed, 0), coalesce(m.standalone_revenue, 0)
  from t
  full join m
    on t.company_id = m.company_id
   and t.site_id is not distinct from m.site_id
   and t.contractor_id is not distinct from m.contractor_id
   and t.month = m.month
$$;

-- Tournées sous le seuil de marge de leur société (companies.margin_alert_pct),
-- toutes non annulées y compris à venir : une tournée planifiée à perte se
-- corrige AVANT d'être roulée. Les pires d'abord, limitées à p_limit.
drop function if exists public.tournee_margin_alerts(text, text, text, text, text, integer);
create function public.tournee_margin_alerts(ws text, p_from text, p_to text, p_company text default null, p_site text default null, p_limit integer default 200)
returns table (
  id text, reference text, name text, scheduled_date text, status text,
  company_id text, client_id text, driver_id text, vehicle_id text, contractor_id text,
  revenue numeric, driver_cost numeric, vehicle_cost numeric, toll_cost numeric, subcontractor_cost numeric, misc_cost numeric,
  total_cost numeric, margin numeric, threshold_pct numeric
)
language sql stable security invoker as $$
  select p.id, t.reference, t.name, p.scheduled_date, p.status,
    p.company_id, p.client_id, p.driver_id, p.vehicle_id, p.contractor_id,
    p.revenue, p.driver_cost, p.vehicle_cost, p.toll_cost, p.subcontractor_cost, p.misc_cost,
    p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost as total_cost,
    p.revenue - (p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost) as margin,
    coalesce(c.margin_alert_pct, 8) as threshold_pct
  from public.tournee_profit_v p
  join public.tournees t on t.id = p.id
  left join public.companies c on c.id = p.company_id
  where p.workspace = ws
    and p.scheduled_date >= p_from and p.scheduled_date <= p_to
    and p.status <> 'Annulee'
    and (p_company is null or p.company_id = p_company)
    and (p_site is null or p.site_id = p_site)
    and (
      p.revenue - (p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost) < 0
      or (p.revenue > 0
          and (p.revenue - (p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost)) / p.revenue * 100 < coalesce(c.margin_alert_pct, 8))
    )
  order by case when p.revenue > 0 then (p.revenue - (p.driver_cost + p.vehicle_cost + p.toll_cost + p.subcontractor_cost + p.misc_cost)) / p.revenue else -1e12 end asc,
    p.scheduled_date asc, p.id asc
  limit greatest(1, least(coalesce(p_limit, 200), 999))
$$;

-- Factures par statut / nature sur une fenêtre de dates d'émission.
-- `overdue` : facture envoyée dont l'échéance est passée (p_today = date du
-- jour Paris, passée par l'app pour ne pas dépendre du fuseau du serveur).
drop function if exists public.invoice_totals(text, text, text, text, text);
create function public.invoice_totals(ws text, p_company text default null, p_from text default null, p_to text default null, p_today text default null)
returns table (status text, kind text, overdue boolean, count bigint, total_ht numeric, total_ttc numeric)
language sql stable security invoker as $$
  select i.status, coalesce(i.kind, 'facture'),
    (i.status = 'Envoyee' and p_today is not null and i.due_date is not null and i.due_date < p_today) as overdue,
    count(*), coalesce(sum(i.total_ht), 0), coalesce(sum(i.total_ttc), 0)
  from public.invoices i
  where i.workspace = ws
    and (p_company is null or i.company_id = p_company)
    and (p_from is null or i.issue_date >= p_from)
    and (p_to is null or i.issue_date <= p_to)
  group by 1, 2, 3
$$;

-- Actions distinctes du journal d'audit (options du filtre de /audit).
drop function if exists public.audit_actions(text);
create function public.audit_actions(ws text)
returns table (action text)
language sql stable security invoker as $$
  select distinct a.action from public.audit_log a where a.workspace = ws order by 1
$$;

-- ── Droits : service_role seulement ─────────────────────────────────────────
do $$
declare
  f text;
  r text;
begin
  foreach r in array array['public', 'anon', 'authenticated'] loop
    if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.tournee_profit_v from %I', r);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.tournee_profit_v to service_role;
  end if;
  foreach f in array array[
    'public.ledger_totals(text, text, text, text)',
    'public.tournee_stats(text, text, text, text, text, text)',
    'public.tournee_margin_alerts(text, text, text, text, text, integer)',
    'public.invoice_totals(text, text, text, text, text)',
    'public.audit_actions(text)'
  ] loop
    execute format('revoke execute on function %s from public', f);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %I', f, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
