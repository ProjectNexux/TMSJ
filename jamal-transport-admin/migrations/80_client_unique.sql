-- 80_client_unique.sql — un seul client par raison sociale et par société.
-- Deux fiches pour le même client = deux factures et un chiffre d'affaires
-- éclaté. Le contrôle applicatif ne suffit pas : deux créations simultanées
-- (deux onglets, deux exploitants) passaient toutes les deux.
-- Idempotent. Si des doublons existent déjà, l'index n'est pas posé et ils
-- sont listés pour arbitrage manuel (on ne fusionne pas des clients tout seul).
do $$
declare dup record; found_dup boolean := false;
begin
  for dup in
    select workspace, company_id, lower(btrim(name)) as nom, count(*) as n
    from public.clients
    group by 1, 2, 3 having count(*) > 1
  loop
    found_dup := true;
    raise notice 'clients : « % » existe % fois (société %, espace %) — à fusionner avant de rejouer', dup.nom, dup.n, dup.company_id, dup.workspace;
  end loop;
  if not found_dup then
    create unique index if not exists clients_one_name_per_company
      on public.clients (workspace, company_id, lower(btrim(name)));
  end if;
end $$;
