import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { createTournee } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getSiteOptions } from "@/lib/queries";
import { getClientOptions } from "@/lib/missions";
import { defaultTourneeWindow, getDriverOptions, getTournees, getVehicleOptions, shiftIso, totalsOf, TOURNEES_LIMIT, windowFromParams } from "@/lib/tournees";
import { getChecksSummary } from "@/lib/vehicle-check";
import { getWorkspace } from "@/lib/workspace";
import { modulePageGuard } from "@/lib/session";
import { EmptyState } from "@/components/empty-state";

export const dynamic = "force-dynamic";

/**
 * Liste des tournées sur une fenêtre de dates (défaut −30 / +30 jours, 500
 * lignes max). Les modifications se font sur la fiche de chaque tournée.
 */
export default async function TourneesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  const params = await searchParams;
  const window = windowFromParams(params, defaultTourneeWindow());
  const [tournees, checks, drivers, vehicles, sites, clientOptions] = await Promise.all([
    getTournees(undefined, window),
    getChecksSummary(await getWorkspace(), window),
    getDriverOptions(),
    getVehicleOptions(),
    getSiteOptions(),
    getClientOptions(),
  ]);
  const totals = totalsOf(tournees);
  const span = Math.round((Date.parse(window.to) - Date.parse(window.from)) / 86400000) + 1;
  const link = (from: string, to: string) => `/tournees?from=${from}&to=${to}`;

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Tournées" />

      <nav className="period-switch" aria-label="Fenêtre de dates">
        <Link href={link(shiftIso(window.from, -span), shiftIso(window.to, -span))} className="period-chip">
          <ChevronLeft size={14} aria-hidden="true" /> Période précédente
        </Link>
        <Link href="/tournees" className="period-chip active">Autour d'aujourd'hui</Link>
        <Link href={link(shiftIso(window.from, span), shiftIso(window.to, span))} className="period-chip">
          Période suivante <ChevronRight size={14} aria-hidden="true" />
        </Link>
        <form method="get" action="/tournees" className="inline-form">
          <input type="date" name="from" defaultValue={window.from} aria-label="Du" />
          <input type="date" name="to" defaultValue={window.to} aria-label="Au" />
          <button className="button ghost" type="submit">Afficher</button>
        </form>
        <span className="muted-note">
          {formatDate(window.from)} → {formatDate(window.to)} · {tournees.length} tournée(s){tournees.length >= TOURNEES_LIMIT ? ` (limite ${TOURNEES_LIMIT} atteinte : réduis la fenêtre)` : ""}
        </span>
      </nav>

      <section className="stat-grid" aria-label="Indicateurs tournées">
        <StatCard label="Tournées" value={formatNumber(totals.count)} detail={`${formatNumber(totals.km)} km (réels dès que relevés)`} tone="blue" />
        <StatCard label="CA prévisionnel" value={formatCurrency(totals.revenue)} detail="Tournées planifiées et réalisées (hors annulées)" tone="green" />
        <StatCard label="Coûts" value={formatCurrency(totals.cost)} detail="Chauffeurs + véhicules + péages" tone="orange" />
        <StatCard
          label="Marge"
          value={formatCurrency(totals.margin)}
          detail={`${pct(totals.margin_pct)} de marge`}
          tone={totals.margin >= 0 ? "green" : "red"}
        />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Planifier une tournée</h2>
            <p>Le chauffeur vient du module social, le véhicule de la flotte — la rentabilité se calcule automatiquement</p>
          </div>
        </div>
        <form action={createTournee} className="form-grid">
          <div className="field">
            <label htmlFor="name">Nom de la tournée</label>
            <input id="name" name="name" placeholder="ex: IDF Nord - boucle A" required />
          </div>
          <div className="field">
            <label htmlFor="site_id">Site</label>
            <select id="site_id" name="site_id" required>
              {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="scheduled_date">Date</label>
            <input id="scheduled_date" name="scheduled_date" type="date" required />
          </div>
          <div className="field">
            <label htmlFor="driver_id">Chauffeur (social)</label>
            <select id="driver_id" name="driver_id" defaultValue="">
              <option value="">Non affecté</option>
              {drivers.map((driver) => (
                <option key={driver.id} value={driver.id}>
                  {driver.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="vehicle_id">Véhicule (flotte)</label>
            <select id="vehicle_id" name="vehicle_id" defaultValue="">
              <option value="">Non affecté</option>
              {vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="client_id">Client (pour facturation)</label>
            <select id="client_id" name="client_id" defaultValue="">
              <option value="">Aucun</option>
              {clientOptions.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="billing_mode">Facturation</label>
            <select id="billing_mode" name="billing_mode" defaultValue="forfait">
              <option value="forfait">Forfait jour + km</option>
              <option value="missions">Somme des missions livrées</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="km_estimated">Km estimés</label>
            <input id="km_estimated" name="km_estimated" type="number" step="1" min="0" defaultValue={150} />
          </div>
          <div className="field">
            <label htmlFor="hours_estimated">Heures estimées</label>
            <input id="hours_estimated" name="hours_estimated" type="number" step="0.5" min="0" max="24" defaultValue={7} />
          </div>
          <div className="field">
            <label htmlFor="revenue_flat">Forfait jour (€)</label>
            <input id="revenue_flat" name="revenue_flat" type="number" step="0.01" min="0" defaultValue={520} />
          </div>
          <div className="field">
            <label htmlFor="revenue_km_rate">Tarif km facture (€/km)</label>
            <input id="revenue_km_rate" name="revenue_km_rate" type="number" step="0.01" min="0" defaultValue={0.3} />
          </div>
          <div className="field">
            <label htmlFor="toll_cost">Péages (€)</label>
            <input id="toll_cost" name="toll_cost" type="number" step="0.01" min="0" defaultValue={0} />
          </div>
          <div className="full">
            <button className="button" type="submit">
              <Plus size={16} aria-hidden="true" />
              Planifier
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Tournées et rentabilité</h2>
            <p>Revenu vs coût chauffeur + véhicule + péages, par tournée — clique une référence pour la fiche</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table table-cards">
            <thead>
              <tr>
                <th>Référence</th>
                <th>Tournée</th>
                <th>Date</th>
                <th>Chauffeur</th>
                <th>Véhicule</th>
                <th className="num">Km</th>
                <th className="num">CA</th>
                <th className="num">Coûts</th>
                <th className="num">Marge</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {tournees.length === 0 ? (
                <tr><td colSpan={10}><EmptyState title="Aucune tournée sur la période" hint="Change la période ci-dessus, ou planifie une tournée avec le formulaire au-dessus du tableau." /></td></tr>
              ) : (
                tournees.map((tournee) => {
                  const c = checks.get(tournee.id);
                  return (
                    <tr id={tournee.id} key={tournee.id}>
                      <td className="strong-cell" data-label="Référence"><Link href={`/tournees/${tournee.id}`}>{tournee.reference}</Link></td>
                      <td data-label="Tournée">
                        {tournee.name}
                        <div className="muted-note">
                          {tournee.company_name} · {tournee.site_name}
                          {tournee.contractor_name ? ` · ST: ${tournee.contractor_name}` : ""}
                          {tournee.billing_mode === "missions" ? " · facturée aux missions" : ""}
                        </div>
                        <Link href={`/tournees/${tournee.id}/etat-des-lieux`} className="muted-note" title="Photos du véhicule, kilométrages, pleins">
                          {!c
                            ? "État des lieux"
                            : `État des lieux${c.depart !== null && c.retour !== null ? ` · ${c.retour - c.depart} km réels` : c.depart !== null ? " · départ relevé" : ""}${c.liters > 0 ? ` · ${c.liters} L` : ""}`}
                        </Link>
                      </td>
                      <td data-label="Date">{formatDate(tournee.scheduled_date)}</td>
                      <td data-label="Chauffeur">{tournee.driver_name ?? "Non affecté"}</td>
                      <td data-label="Véhicule">{tournee.vehicle_plate ?? "Non affecté"}</td>
                      <td className="num" data-label="Km">
                        {formatNumber(tournee.km_real ?? tournee.km_estimated)}
                        {tournee.km_real !== null ? <div className="muted-note">réels</div> : null}
                      </td>
                      <td className="num" data-label="CA">{formatCurrency(tournee.profitability.revenue)}</td>
                      <td className="num" data-label="Coûts">{formatCurrency(tournee.profitability.total_cost)}</td>
                      <td className={`num ${tournee.profitability.margin >= 0 ? "margin-positive" : "margin-negative"}`} data-label="Marge">
                        {formatCurrency(tournee.profitability.margin)}
                        <div className="muted-note">
                          {tournee.profitability.revenue > 0 ? pct(tournee.profitability.margin_pct) : "aucun tarif saisi"}
                        </div>
                      </td>
                      <td data-label="État">
                        <StatusPill value={tournee.status} />
                        {tournee.billed_invoice_id ? <div className="muted-note">Facturée</div> : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
