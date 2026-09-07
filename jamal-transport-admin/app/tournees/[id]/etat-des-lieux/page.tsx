import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Fuel, Gauge } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { modulePageGuard } from "@/lib/session";
import { getScope, getWorkspace } from "@/lib/workspace";
import { findInScope } from "@/lib/scope";
import { supa } from "@/lib/db";
import { getTourneeChecks, SIDE_LABELS, SIDES } from "@/lib/vehicle-check";
import { formatCurrency, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const parisTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Ce que le chauffeur a relevé sur une tournée : photos du véhicule au départ
 * et au retour, kilométrages, pleins. Les photos sont servies par URL signée
 * (10 min) depuis le bucket privé.
 */
export default async function EtatDesLieuxPage({ params }: { params: Promise<{ id: string }> }) {
  // Écran du module Exploitation : même garde que la liste des tournées.
  await modulePageGuard("exploitation");
  const { id } = await params;
  const ws = await getWorkspace();
  const scope = await getScope();
  const inScope = await findInScope("tournees", id, ws, scope);
  if (!inScope) notFound();

  const { data: t } = await supa()
    .from("tournees")
    .select("id, reference, name, scheduled_date, status, km_estimated, fuel_cost_override, employees(first_name, last_name), vehicles(plate, mileage)")
    .eq("id", id)
    .eq("workspace", ws)
    .maybeSingle();
  if (!t) notFound();
  const tour = t as any;
  const checks = await getTourneeChecks(ws, id);

  const Check = ({ phase, label }: { phase: "depart" | "retour"; label: string }) => {
    const c = checks[phase];
    return (
      <div className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <Gauge size={16} aria-hidden="true" /> {label}
            </h2>
            <p>{c ? `${parisTime(c.created_at)} · ${c.driver_name ?? "chauffeur"} · ${c.mileage.toLocaleString("fr-FR")} km` : "Pas encore relevé"}</p>
          </div>
        </div>
        {c ? (
          <>
            <div className="check-photos">
              {SIDES.map((side) => {
                const p = c.photos.find((x) => x.side === side);
                return (
                  <figure key={side}>
                    {p?.url ? <img src={p.url} alt={SIDE_LABELS[side]} /> : <div className="check-missing">Photo absente</div>}
                    <figcaption>{SIDE_LABELS[side]}</figcaption>
                  </figure>
                );
              })}
            </div>
            {c.notes ? <p className="muted-note">Remarque du chauffeur : {c.notes}</p> : null}
          </>
        ) : (
          <div className="check-missing">
            {phase === "depart" ? "Le chauffeur n'a pas encore démarré cette tournée depuis son téléphone." : "La tournée n'est pas encore terminée depuis le téléphone."}
          </div>
        )}
      </div>
    );
  };

  return (
    <main className="page">
      <PageHeader eyebrow="Exploitation" title={`État des lieux · ${tour.reference}`} />
      <p>
        <Link href="/tournees" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour aux tournées
        </Link>
      </p>

      <section className="stat-grid">
        <article className="stat-card">
          <span>Tournée</span>
          <strong className="stat-text">{tour.name}</strong>
          <small>
            {formatDate(tour.scheduled_date)} · <StatusPill value={tour.status} />
          </small>
        </article>
        <article className="stat-card blue">
          <span>Véhicule · chauffeur</span>
          <strong className="stat-text">{tour.vehicles?.plate ?? "—"}</strong>
          <small>{tour.employees ? `${tour.employees.first_name} ${tour.employees.last_name}` : "Non affecté"}</small>
        </article>
        <article className="stat-card green">
          <span>Km réels</span>
          <strong>{checks.km_real !== null ? checks.km_real.toLocaleString("fr-FR") : "—"}</strong>
          <small>estimés : {Number(tour.km_estimated ?? 0).toLocaleString("fr-FR")} km</small>
        </article>
        <article className="stat-card orange">
          <span>Carburant</span>
          <strong>{checks.liters_total.toLocaleString("fr-FR")} L</strong>
          <small>{checks.fuel_amount_total > 0 ? `${formatCurrency(checks.fuel_amount_total)} · pris en compte dans la rentabilité` : "aucun montant déclaré"}</small>
        </article>
      </section>

      <section className="grid-2">
        <Check phase="depart" label="Départ" />
        <Check phase="retour" label="Retour" />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <Fuel size={16} aria-hidden="true" /> Pleins de carburant
            </h2>
            <p>Litrage et montant déclarés par le chauffeur, avec la photo de la pompe avant et après.</p>
          </div>
        </div>
        {checks.fuel.length === 0 ? (
          <p className="muted-note">Aucun plein déclaré sur cette tournée.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Quand</th>
                  <th>Chauffeur</th>
                  <th>Litres</th>
                  <th>Montant</th>
                  <th>Km</th>
                  <th>Photos</th>
                </tr>
              </thead>
              <tbody>
                {checks.fuel.map((f) => (
                  <tr key={f.id}>
                    <td>{parisTime(f.created_at)}</td>
                    <td>{f.driver_name ?? "—"}</td>
                    <td className="strong-cell">{f.liters.toLocaleString("fr-FR")} L</td>
                    <td>{f.amount !== null ? formatCurrency(f.amount) : "—"}</td>
                    <td>{f.mileage ? f.mileage.toLocaleString("fr-FR") : "—"}</td>
                    <td>
                      {f.photo_before_url ? <a href={f.photo_before_url} target="_blank" rel="noreferrer">avant</a> : "—"} ·{" "}
                      {f.photo_after_url ? <a href={f.photo_after_url} target="_blank" rel="noreferrer">après</a> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
