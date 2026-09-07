import Link from "next/link";
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { createRecurringTournees } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatDate, formatNumber, pct } from "@/lib/format";
import { getSiteOptions } from "@/lib/queries";
import { getClientOptions } from "@/lib/missions";
import { getDriverOptions, getVehicleOptions } from "@/lib/tournees";
import { buildDriverLanes, detectConflicts, getWeek, mondayOf, PLANNING_WEEK_LIMIT, shiftDays } from "@/lib/planning";
import { DriverGantt } from "@/components/planning/driver-gantt";
import { todayParis } from "@/lib/format";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<{ semaine?: string; vue?: string; site?: string }>;
}) {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  const { semaine, vue, site } = await searchParams;
  const view = vue === "chauffeurs" ? "chauffeurs" : "semaine";
  const weekStart = semaine && /^\d{4}-\d{2}-\d{2}$/.test(semaine) ? mondayOf(new Date(`${semaine}T00:00:00Z`)) : mondayOf();
  const days = await getWeek(weekStart, site ?? null);
  const conflicts = detectConflicts(days);
  const [drivers, vehicles, sites, clients] = await Promise.all([
    getDriverOptions(),
    getVehicleOptions(),
    getSiteOptions(),
    getClientOptions(),
  ]);

  const lanes = buildDriverLanes(days, drivers);
  // Grosse exploitation : au-delà du plafond, on le dit au lieu d'afficher une
  // semaine incomplète sans prévenir (le filtre par site remet le compte à zéro).
  const shown = days.reduce((n, d) => n + d.tournees.length, 0);
  const capped = shown >= PLANNING_WEEK_LIMIT;
  const all = days.flatMap((d) => d.tournees).filter((t) => t.status !== "Annulee");
  const revenue = all.reduce((s, t) => s + t.profitability.revenue, 0);
  const cost = all.reduce((s, t) => s + t.profitability.total_cost, 0);
  const km = all.reduce((s, t) => s + t.km_estimated, 0);

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title="Planning" />

      <nav className="period-switch" aria-label="Navigation semaine">
        <Link href={`/planning?semaine=${shiftDays(weekStart, -7)}&vue=${view}`} className="period-chip">
          <ChevronLeft size={14} aria-hidden="true" /> Semaine précédente
        </Link>
        <Link href={`/planning?vue=${view}`} className="period-chip active">Semaine courante</Link>
        <Link href={`/planning?semaine=${shiftDays(weekStart, 7)}&vue=${view}`} className="period-chip">
          Semaine suivante <ChevronRight size={14} aria-hidden="true" />
        </Link>
        <span className="muted-note">
          {formatDate(weekStart)} → {formatDate(shiftDays(weekStart, 6))}
        </span>
      </nav>

      {capped ? (
        <p className="access-notice">
          Semaine très chargée : seules les {PLANNING_WEEK_LIMIT} premières tournées sont affichées. Filtre par site pour voir le reste
          {sites.length ? " — " : ""}
          {sites.map((s) => (
            <Link key={s.id} href={`/planning?semaine=${weekStart}&vue=${view}&site=${s.id}`} className="link-inline">
              {s.label}{" "}
            </Link>
          ))}
        </p>
      ) : null}
      {site ? (
        <p className="muted-note">
          Filtré sur un site — <Link href={`/planning?semaine=${weekStart}&vue=${view}`}>voir tous les sites</Link>
        </p>
      ) : null}

      <section className="stat-grid" aria-label="Indicateurs de la semaine">
        <StatCard label="Tournées" value={formatNumber(all.length)} detail={`${formatNumber(km)} km`} tone="blue" />
        <StatCard label="CA semaine" value={formatCurrency(revenue)} detail="Revenu des tournées" tone="green" />
        <StatCard label="Coûts" value={formatCurrency(cost)} detail="Chauffeurs + véhicules + péages" tone="orange" />
        <StatCard
          label="Marge"
          value={formatCurrency(revenue - cost)}
          detail={`${pct(revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0)} de marge`}
          tone={revenue - cost >= 0 ? "green" : "red"}
        />
      </section>

      {conflicts.length > 0 ? (
        <section className="panel conflict-panel">
          <div className="panel-header">
            <div>
              <h2><AlertTriangle size={16} aria-hidden="true" /> Conflits d'affectation</h2>
              <p>Un chauffeur ou un véhicule affecté à deux tournées le même jour</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Type</th><th>Concerné</th><th>Tournées</th></tr></thead>
              <tbody>
                {conflicts.map((c, i) => (
                  <tr key={`${c.date}-${c.who}-${i}`}>
                    <td>{formatDate(c.date)}</td>
                    <td><StatusPill value="Manquant" /> {c.kind}</td>
                    <td className="strong-cell">{c.who}</td>
                    <td>{c.references.join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <nav className="period-switch" aria-label="Type de vue">
        <Link href={`/planning?semaine=${weekStart}&vue=semaine`} className={view === "semaine" ? "period-chip active" : "period-chip"}>
          Par jour
        </Link>
        <Link href={`/planning?semaine=${weekStart}&vue=chauffeurs`} className={view === "chauffeurs" ? "period-chip active" : "period-chip"}>
          Par chauffeur
        </Link>
        <span className="muted-note">
          {view === "chauffeurs"
            ? "Qui est chargé, qui est libre — et ce qui n'a encore personne"
            : "Les tournées de chaque jour, avec leur marge"}
        </span>
      </nav>

      {view === "chauffeurs" ? (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Charge par chauffeur</h2>
              <p>La ligne « Non affecté » doit être vide avant le jour J — affecté directement depuis la carte</p>
            </div>
          </div>
          <DriverGantt lanes={lanes} days={days} drivers={drivers} vehicles={vehicles} today={todayParis()} />
        </section>
      ) : (
      <section className="week-grid">
        {days.map((day) => (
          <article className={day.tournees.length ? "week-day" : "week-day empty"} key={day.date}>
            <header>
              <strong>{day.weekday}</strong>
              <span className="muted-note">{formatDate(day.date)}</span>
            </header>
            {day.tournees.length === 0 ? (
              <p className="muted-note">—</p>
            ) : (
              <>
                {day.tournees.map((t) => (
                  <div className="week-card" key={t.id}>
                    <div className="week-card-head">
                      <strong>{t.reference}</strong>
                      <StatusPill value={t.status} />
                    </div>
                    <p>{t.name}</p>
                    <p className="muted-note">
                      {t.driver_name ?? "Chauffeur ?"} · {t.vehicle_plate ?? "Véhicule ?"}
                    </p>
                    <p className={t.profitability.margin >= 0 ? "margin-positive" : "margin-negative"}>
                      {formatCurrency(t.profitability.margin)} de marge
                    </p>
                  </div>
                ))}
                <p className="week-total">
                  {formatCurrency(day.revenue)} CA · <span className={day.margin >= 0 ? "margin-positive" : "margin-negative"}>{formatCurrency(day.margin)}</span>
                </p>
              </>
            )}
          </article>
        ))}
      </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Planifier une tournée récurrente</h2>
            <p>Une seule saisie génère toutes les occurrences (ex : tous les lundis pendant 12 semaines)</p>
          </div>
        </div>
        <form action={createRecurringTournees} className="form-grid">
          <div className="field">
            <label htmlFor="p_name">Nom de la tournée</label>
            <input id="p_name" name="name" placeholder="ex: IDF Nord - boucle A" required />
          </div>
          <div className="field">
            <label htmlFor="p_site">Site</label>
            <select id="p_site" name="site_id" required>
              {sites.length === 0 ? <option value="">Crée d'abord un site</option> : null}
              {sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_date">Première date</label>
            <input id="p_date" name="scheduled_date" type="date" required />
          </div>
          <div className="field">
            <label htmlFor="p_type">Récurrence</label>
            <select id="p_type" name="recurrence_type" defaultValue="hebdomadaire">
              <option value="quotidien">Quotidienne</option>
              <option value="hebdomadaire">Hebdomadaire</option>
              <option value="mensuel">Mensuelle</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_count">Nombre d'occurrences</label>
            <input id="p_count" name="occurrences" type="number" min="1" max="120" defaultValue={1} />
          </div>
          <div className="field">
            <label htmlFor="p_skip">Sauter les week-ends</label>
            <select id="p_skip" name="skip_weekends" defaultValue="1">
              <option value="1">Oui</option>
              <option value="">Non</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_driver">Chauffeur</label>
            <select id="p_driver" name="driver_id" defaultValue="">
              <option value="">Non affecté</option>
              {drivers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_vehicle">Véhicule</label>
            <select id="p_vehicle" name="vehicle_id" defaultValue="">
              <option value="">Non affecté</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_client">Client (facturation)</label>
            <select id="p_client" name="client_id" defaultValue="">
              <option value="">Aucun</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="p_km">Km estimés</label>
            <input id="p_km" name="km_estimated" type="number" min="0" defaultValue={150} />
          </div>
          <div className="field">
            <label htmlFor="p_hours">Heures estimées</label>
            <input id="p_hours" name="hours_estimated" type="number" step="0.5" min="0" defaultValue={7} />
          </div>
          <div className="field">
            <label htmlFor="p_flat">Forfait jour (€)</label>
            <input id="p_flat" name="revenue_flat" type="number" step="0.01" min="0" defaultValue={520} />
          </div>
          <div className="field">
            <label htmlFor="p_rate">Tarif km (€/km)</label>
            <input id="p_rate" name="revenue_km_rate" type="number" step="0.01" min="0" defaultValue={0.3} />
          </div>
          <div className="field">
            <label htmlFor="p_toll">Péages (€)</label>
            <input id="p_toll" name="toll_cost" type="number" step="0.01" min="0" defaultValue={0} />
          </div>
          <div className="full">
            <button className="button" type="submit">
              <CalendarPlus size={16} aria-hidden="true" />
              Générer les tournées
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
