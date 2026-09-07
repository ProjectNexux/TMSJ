-- 70_search_path.sql — hygiène : figer le search_path des fonctions.
-- Sans cela, une fonction résout ses tables selon le search_path de l'appelant
-- (alerte « Function Search Path Mutable » du linter Supabase).
-- Idempotent.
do $$
declare sig text;
begin
  for sig in
    select p.oid::regprocedure::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and coalesce(array_to_string(p.proconfig, ','), '') not like '%search_path%'
  loop
    execute format('alter function %s set search_path = public, pg_temp', sig);
  end loop;
end $$;
