-- 40_social.sql — pré-paie (agent D). Idempotent, Supabase Postgres 15+.

-- Origine des heures TMS écrites par « Recalculer » : relevé réel du
-- chauffeur (driver_activities), estimation des tournées, ou les deux.
alter table public.payroll_variables add column if not exists tms_hours_source text;
alter table public.payroll_variables drop constraint if exists payroll_variables_tms_hours_source_check;
alter table public.payroll_variables add constraint payroll_variables_tms_hours_source_check
  check (tms_hours_source is null or tms_hours_source in ('reel', 'estime', 'mixte'));

-- Champs automatiques (jours, heures supp, heures d'absence) modifiés à la
-- main : le recalcul depuis l'exploitation ne les écrase plus.
alter table public.payroll_variables add column if not exists manual_fields text[] not null default '{}';

-- Bornes de saisie : ce que l'écran refuse, la base le refuse aussi.
alter table public.payroll_variables drop constraint if exists payroll_variables_bounds_check;
alter table public.payroll_variables add constraint payroll_variables_bounds_check check (
  worked_days >= 0 and worked_days <= 31
  and overtime_hours >= 0 and overtime_hours <= 200
  and unpaid_absence_hours >= 0 and unpaid_absence_hours <= 400
  and bonus_amount >= 0 and deductions >= 0 and km_allowance >= 0
  and (meal_allowance_amount is null or meal_allowance_amount >= 0)
);

-- L'ancien recalcul forçait le panier à 0 quand un chauffeur n'avait pas de
-- tournée, ce qui le supprimait définitivement (0 n'est jamais remis à null).
-- Le formulaire ne permettait pas de saisir le panier : tout 0 stocké vient de
-- ce bug → retour au calcul automatique (les lignes déjà transmises, « Pret
-- paie », ne sont pas touchées).
update public.payroll_variables set meal_allowance_amount = null
 where meal_allowance_amount = 0 and status <> 'Pret paie';
