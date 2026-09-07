-- 50_scope.sql — périmètre du journal d'audit + verrouillage des fonctions.
-- Idempotent, rejouable sur la base réelle (Supabase Postgres 15+).

-- 1. Le journal d'audit porte désormais la société concernée : un gérant de
--    société (ou un chef de site) ne voit que les entrées de SA société.
--    Les entrées sans société (tâches système, actions du groupe) restent
--    visibles du seul gérant de groupe. Nullable : l'historique existant
--    n'a pas de société connue.
alter table public.audit_log add column if not exists company_id text;

create index if not exists audit_log_ws_company_created_idx
  on public.audit_log (workspace, company_id, created_at desc);

-- 2. Verrou final : aucune fonction du schéma public n'est exécutable par les
--    rôles publics. Toute fonction appelée par l'app l'est via la clé secrète
--    (service_role), qui garde ses droits (grants explicites des migrations).
--    Idempotent : « revoke » sur un droit absent est sans effet.
do $$
declare
  r text;
begin
  revoke execute on all functions in schema public from public;
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on all functions in schema public from %I', r);
    end if;
  end loop;
end $$;
