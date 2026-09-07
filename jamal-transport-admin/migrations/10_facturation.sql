-- 10_facturation.sql — facturation / trésorerie / avoirs (agent A).
-- Idempotent, Supabase Postgres 15+.

-- ── Factures : brouillon sans numéro, avoirs, encaissement ──────────────────
alter table public.invoices alter column invoice_number drop not null;
alter table public.invoices add column if not exists kind text not null default 'facture';
alter table public.invoices add column if not exists credit_of_invoice_id text;
alter table public.invoices add column if not exists credited_by_invoice_id text;
alter table public.invoices add column if not exists paid_at text;
alter table public.invoices add column if not exists paid_account_id text;
-- Mentions figées à la génération (comme seller_name…) : forme juridique,
-- capital, RCS, régime de TVA du vendeur, n° TVA du client.
alter table public.invoices add column if not exists seller_legal_form text;
alter table public.invoices add column if not exists seller_capital text;
alter table public.invoices add column if not exists seller_rcs text;
alter table public.invoices add column if not exists seller_vat_regime text;
alter table public.invoices add column if not exists client_vat text;

alter table public.invoices drop constraint if exists invoices_kind_check;
alter table public.invoices add constraint invoices_kind_check check (kind in ('facture', 'avoir'));
alter table public.invoices drop constraint if exists invoices_status_check;
alter table public.invoices add constraint invoices_status_check check (status in ('Brouillon', 'Envoyee', 'Payee', 'Annulee'));
alter table public.invoices drop constraint if exists invoices_credit_of_invoice_id_fkey;
alter table public.invoices add constraint invoices_credit_of_invoice_id_fkey
  foreign key (credit_of_invoice_id) references public.invoices(id) on delete set null;
alter table public.invoices drop constraint if exists invoices_credited_by_invoice_id_fkey;
alter table public.invoices add constraint invoices_credited_by_invoice_id_fkey
  foreign key (credited_by_invoice_id) references public.invoices(id) on delete set null;
alter table public.invoices drop constraint if exists invoices_paid_account_id_fkey;
alter table public.invoices add constraint invoices_paid_account_id_fkey
  foreign key (paid_account_id) references public.cash_accounts(id) on delete set null;
-- Une facture émise (numérotée) l'est une seule fois ; la contrainte unique
-- (workspace, invoice_number) existante tolère les NULL des brouillons.
create index if not exists invoices_workspace_issue_date_idx on public.invoices (workspace, issue_date);

-- ── Mentions légales ────────────────────────────────────────────────────────
alter table public.invoice_settings add column if not exists legal_form text;
alter table public.invoice_settings add column if not exists capital text;
alter table public.invoice_settings add column if not exists rcs text;
alter table public.invoice_settings add column if not exists vat_regime text not null default 'encaissements';
alter table public.invoice_settings drop constraint if exists invoice_settings_vat_regime_check;
alter table public.invoice_settings add constraint invoice_settings_vat_regime_check check (vat_regime in ('encaissements', 'debits'));
-- Deux sociétés d'un même espace ne partagent pas un préfixe : les numéros
-- (workspace, invoice_number) entreraient en collision (les compteurs sont par
-- société). Doublons existants : la première ligne garde son préfixe, les
-- autres reçoivent un suffixe numérique (à revoir dans Facturation → Paramètres).
do $$
declare r record;
begin
  for r in
    select id, prefix, row_number() over (partition by workspace, prefix order by id) as rn
    from public.invoice_settings
  loop
    if r.rn > 1 then
      update public.invoice_settings set prefix = left(r.prefix, 5) || r.rn where id = r.id;
      raise notice 'invoice_settings % : préfixe % dupliqué, renommé en %', r.id, r.prefix, left(r.prefix, 5) || r.rn;
    end if;
  end loop;
end $$;
alter table public.invoice_settings drop constraint if exists invoice_settings_workspace_prefix_key;
alter table public.invoice_settings add constraint invoice_settings_workspace_prefix_key unique (workspace, prefix);

-- ── Trésorerie / compta : un seul encaissement par facture ──────────────────
create unique index if not exists cash_transactions_invoice_once
  on public.cash_transactions (workspace, source, source_id) where source = 'invoice';
create unique index if not exists ledger_entries_invoice_once
  on public.ledger_entries (workspace, source, source_id) where source = 'invoice';

-- Un seul compte par défaut par espace : on garde le plus ancien, les autres
-- repassent à 0 avant de poser l'index.
do $$
begin
  update public.cash_accounts c set is_default = 0
  where c.is_default = 1
    and c.id <> (
      select o.id from public.cash_accounts o
      where o.workspace = c.workspace and o.is_default = 1
      order by o.created_at, o.id limit 1
    );
end $$;
create unique index if not exists cash_accounts_one_default_per_workspace
  on public.cash_accounts (workspace) where is_default = 1;

-- ── create_invoice : génération atomique (facture + lignes + marquage) ──────
-- p = { workspace, invoice: {id, company_id, client_id, period, tva_rate,
--       total_ht, total_tva, total_ttc, seller_*, client_*},
--       lines: [{id, label, quantity, unit_price, total_ht, tournee_id, mission_id, position}],
--       tournee_ids: [...], mission_ids: [...] }
-- Si une tournée/mission n'est plus revendicable (déjà facturée), tout est
-- annulé : deux clics simultanés sur « Générer » ne font qu'une facture.
create or replace function public.create_invoice(p jsonb)
returns public.invoices
language plpgsql
as $$
declare
  ws text := p->>'workspace';
  inv jsonb := p->'invoice';
  n_expected integer;
  n_done integer;
  claimed_tournees text[];
  result public.invoices;
begin
  if ws is null or inv is null then raise exception 'PAYLOAD_INVALIDE'; end if;

  insert into public.invoices (
    id, workspace, company_id, client_id, invoice_number, status, kind, issue_date, due_date, period,
    tva_rate, total_ht, total_tva, total_ttc,
    seller_name, seller_address, seller_siret, seller_vat, seller_iban,
    seller_legal_form, seller_capital, seller_rcs, seller_vat_regime,
    client_name, client_address, client_siret, client_vat
  ) values (
    coalesce(inv->>'id', gen_random_uuid()::text), ws, inv->>'company_id', inv->>'client_id', null, 'Brouillon', 'facture',
    -- Un brouillon n'est pas encore émis : sa date d'émission réelle est posée
    -- par issue_invoice ; la colonne est non nulle, on y met la date du jour.
    coalesce(inv->>'issue_date', to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD')), null, inv->>'period',
    coalesce((inv->>'tva_rate')::numeric, 20), coalesce((inv->>'total_ht')::numeric, 0),
    coalesce((inv->>'total_tva')::numeric, 0), coalesce((inv->>'total_ttc')::numeric, 0),
    inv->>'seller_name', inv->>'seller_address', inv->>'seller_siret', inv->>'seller_vat', inv->>'seller_iban',
    inv->>'seller_legal_form', inv->>'seller_capital', inv->>'seller_rcs', inv->>'seller_vat_regime',
    inv->>'client_name', inv->>'client_address', inv->>'client_siret', inv->>'client_vat'
  ) returning * into result;

  insert into public.invoice_lines (id, invoice_id, label, quantity, unit_price, total_ht, tournee_id, mission_id, "position")
  select coalesce(l->>'id', gen_random_uuid()::text), result.id, l->>'label',
         coalesce((l->>'quantity')::numeric, 1), coalesce((l->>'unit_price')::numeric, 0), coalesce((l->>'total_ht')::numeric, 0),
         l->>'tournee_id', l->>'mission_id', coalesce((l->>'position')::integer, 0)
  from jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) as l;

  -- Tournées : seules celles encore libres et terminées sont prises.
  select count(*) into n_expected from jsonb_array_elements_text(coalesce(p->'tournee_ids', '[]'::jsonb));
  if n_expected > 0 then
    with upd as (
      update public.tournees t set billed_invoice_id = result.id
      where t.workspace = ws and t.company_id = result.company_id
        and t.id in (select value from jsonb_array_elements_text(p->'tournee_ids'))
        and t.billed_invoice_id is null and t.status = 'Terminee'
      returning t.id
    )
    select array_agg(id), count(*) into claimed_tournees, n_done from upd;
    if coalesce(n_done, 0) <> n_expected then raise exception 'DEJA_FACTUREE'; end if;
    update public.missions set billing_status = 'Facturee'
    where workspace = ws and tournee_id = any(claimed_tournees);
  end if;

  -- Missions hors tournée : même principe.
  select count(*) into n_expected from jsonb_array_elements_text(coalesce(p->'mission_ids', '[]'::jsonb));
  if n_expected > 0 then
    update public.missions m set billing_status = 'Facturee'
    where m.workspace = ws and m.company_id = result.company_id
      and m.id in (select value from jsonb_array_elements_text(p->'mission_ids'))
      and m.billing_status = 'A facturer' and m.status = 'Livree';
    get diagnostics n_done = row_count;
    if n_done <> n_expected then raise exception 'DEJA_FACTUREE'; end if;
  end if;

  return result;
end $$;

-- ── issue_invoice : Brouillon → Envoyee, numéro + dates dans la transaction ─
create or replace function public.issue_invoice(
  p_workspace text, p_invoice_id text, p_prefix text, p_issue_date text, p_due_days integer
)
returns public.invoices
language plpgsql
as $$
declare
  inv public.invoices;
  num text;
begin
  select * into inv from public.invoices
  where id = p_invoice_id and workspace = p_workspace for update;
  if not found then raise exception 'FACTURE_INTROUVABLE'; end if;
  if inv.status <> 'Brouillon' then raise exception 'FACTURE_NON_BROUILLON'; end if;
  if p_issue_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'DATE_INVALIDE'; end if;

  -- Une facture déjà numérotée (données antérieures) garde son numéro.
  num := coalesce(inv.invoice_number, public.next_invoice_number(p_workspace, p_prefix, inv.company_id));

  update public.invoices set
    status = 'Envoyee',
    invoice_number = num,
    issue_date = p_issue_date,
    -- Transport de marchandises : 30 jours maximum (art. L441-11 C. com.).
    due_date = to_char(p_issue_date::date + least(greatest(coalesce(p_due_days, 30), 0), 30), 'YYYY-MM-DD')
  where id = inv.id and status = 'Brouillon'
  returning * into inv;
  return inv;
end $$;

-- ── mark_invoice_paid : Envoyee → Payee + trésorerie + compta, atomique ─────
create or replace function public.mark_invoice_paid(
  p_workspace text, p_invoice_id text, p_paid_on text, p_account_id text, p_actor text
)
returns public.invoices
language plpgsql
as $$
declare
  inv public.invoices;
  acc public.cash_accounts;
begin
  if p_paid_on !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'DATE_INVALIDE'; end if;
  select * into acc from public.cash_accounts where id = p_account_id and workspace = p_workspace for update;
  if not found then raise exception 'COMPTE_INTROUVABLE'; end if;

  -- Update conditionnel : le second appel concurrent bloque sur la ligne,
  -- revoit le WHERE une fois le premier validé, et ne touche 0 ligne.
  update public.invoices set status = 'Payee', paid_at = p_paid_on, paid_account_id = acc.id
  where id = p_invoice_id and workspace = p_workspace and status = 'Envoyee' and kind = 'facture'
  returning * into inv;
  if not found then raise exception 'FACTURE_NON_ENVOYEE'; end if;

  insert into public.cash_transactions (id, workspace, account_id, label, category, amount, date, source, source_id)
  values (gen_random_uuid()::text, p_workspace, acc.id,
          'Facture ' || coalesce(inv.invoice_number, '?') || ' · ' || coalesce(inv.client_name, 'client'),
          'Facture client', inv.total_ttc, p_paid_on, 'invoice', inv.id);

  update public.cash_accounts set balance = coalesce(balance, 0) + inv.total_ttc where id = acc.id;

  -- Recette rattachée au mois d'ENCAISSEMENT (TVA sur les encaissements),
  -- pas à la période de prestation de la facture.
  insert into public.ledger_entries (id, workspace, company_id, site_id, label, type, amount, tax_rate, status, period, due_date, attachment_required, source, source_id)
  values (gen_random_uuid()::text, p_workspace, inv.company_id, null,
          'Facture ' || coalesce(inv.invoice_number, '?') || ' encaissée', 'Recette', inv.total_ht, inv.tva_rate,
          'Pret', left(p_paid_on, 7), null, 0, 'invoice', inv.id);

  insert into public.audit_log (id, workspace, actor_email, action, entity, entity_id, detail)
  values (gen_random_uuid()::text, p_workspace, coalesce(p_actor, 'système'), 'encaissement', 'invoices', inv.id,
          'Facture ' || coalesce(inv.invoice_number, '?') || ' encaissée le ' || p_paid_on);
  return inv;
end $$;

-- ── create_credit_note : avoir sur une facture émise ────────────────────────
-- L'avoir (kind='avoir', série AV-<préfixe>) reprend les lignes en négatif,
-- est émis immédiatement (Envoyee) ; l'origine passe Annulee et ses tournées /
-- missions redeviennent facturables.
create or replace function public.create_credit_note(
  p_workspace text, p_invoice_id text, p_prefix text, p_issue_date text, p_actor text
)
returns public.invoices
language plpgsql
as $$
declare
  origin public.invoices;
  credit public.invoices;
  num text;
  freed text[];
begin
  if p_issue_date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'DATE_INVALIDE'; end if;
  select * into origin from public.invoices where id = p_invoice_id and workspace = p_workspace for update;
  if not found then raise exception 'FACTURE_INTROUVABLE'; end if;
  if origin.kind <> 'facture' then raise exception 'AVOIR_SUR_AVOIR'; end if;
  if origin.status not in ('Envoyee', 'Payee') or origin.credited_by_invoice_id is not null then
    raise exception 'FACTURE_NON_EMISE';
  end if;

  -- Série distincte des factures (compteur société + ':AV') : pas de trou
  -- dans la numérotation des factures.
  num := public.next_invoice_number(p_workspace, 'AV-' || p_prefix, origin.company_id || ':AV');

  insert into public.invoices (
    id, workspace, company_id, client_id, invoice_number, status, kind, issue_date, due_date, period,
    tva_rate, total_ht, total_tva, total_ttc,
    seller_name, seller_address, seller_siret, seller_vat, seller_iban,
    seller_legal_form, seller_capital, seller_rcs, seller_vat_regime,
    client_name, client_address, client_siret, client_vat, notes, credit_of_invoice_id
  ) values (
    gen_random_uuid()::text, p_workspace, origin.company_id, origin.client_id, num, 'Envoyee', 'avoir', p_issue_date, null, origin.period,
    origin.tva_rate, -origin.total_ht, -origin.total_tva, -origin.total_ttc,
    origin.seller_name, origin.seller_address, origin.seller_siret, origin.seller_vat, origin.seller_iban,
    origin.seller_legal_form, origin.seller_capital, origin.seller_rcs, origin.seller_vat_regime,
    origin.client_name, origin.client_address, origin.client_siret, origin.client_vat,
    'Avoir annulant la facture ' || coalesce(origin.invoice_number, '?') || ' du ' || origin.issue_date,
    origin.id
  ) returning * into credit;

  insert into public.invoice_lines (id, invoice_id, label, quantity, unit_price, total_ht, tournee_id, mission_id, "position")
  select gen_random_uuid()::text, credit.id, l.label, l.quantity, -l.unit_price, -l.total_ht, null, null, l."position"
  from public.invoice_lines l where l.invoice_id = origin.id;

  update public.invoices set status = 'Annulee', credited_by_invoice_id = credit.id
  where id = origin.id and status = origin.status and credited_by_invoice_id is null;
  if not found then raise exception 'FACTURE_NON_EMISE'; end if;

  -- Libération : la prestation reste due, elle sera refacturée.
  with t as (
    update public.tournees set billed_invoice_id = null
    where billed_invoice_id = origin.id and workspace = p_workspace returning id
  )
  select array_agg(id) into freed from t;
  if freed is not null then
    update public.missions set billing_status = 'A facturer' where workspace = p_workspace and tournee_id = any(freed);
  end if;
  update public.missions set billing_status = 'A facturer'
  where workspace = p_workspace
    and id in (select mission_id from public.invoice_lines where invoice_id = origin.id and mission_id is not null);

  insert into public.audit_log (id, workspace, actor_email, action, entity, entity_id, detail)
  values (gen_random_uuid()::text, p_workspace, coalesce(p_actor, 'système'), 'avoir', 'invoices', origin.id,
          'Avoir ' || num || ' émis sur ' || coalesce(origin.invoice_number, '?'));
  return credit;
end $$;

-- ── Droits : fonctions réservées à la clé service ───────────────────────────
-- (revoke tolérant : le rôle `authenticated` n'existe pas sur toutes les bases)
do $$
declare
  sig text;
  r text;
begin
  foreach sig in array array[
    'public.create_invoice(jsonb)',
    'public.issue_invoice(text, text, text, text, integer)',
    'public.mark_invoice_paid(text, text, text, text, text)',
    'public.create_credit_note(text, text, text, text, text)'
  ] loop
    execute format('revoke execute on function %s from public', sig);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %I', sig, r);
      end if;
    end loop;
    execute format('grant execute on function %s to service_role', sig);
  end loop;
end $$;
