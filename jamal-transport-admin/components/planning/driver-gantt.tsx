import Link from "next/link";
import { AlertTriangle, UserRoundCheck } from "lucide-react";
import { StatusPill } from "@/components/status-pill";
import { formatCurrency, formatNumber, pct } from "@/lib/format";
import type { DriverLane, PlanningDay } from "@/lib/planning";
import { assignTournee } from "@/app/actions";

type Option = { id: string; label: string };

/**
 * Planning par ressource : une ligne par chauffeur, une colonne par jour.
 * La première ligne, « Non affecté », est celle qu'on veut voir vide avant le
 * jour J : chaque carte y porte un mini-formulaire d'affectation, qui refuse
 * un chauffeur ou un camion déjà pris ce jour-là.
 */
export function DriverGantt({
  lanes,
  days,
  drivers,
  vehicles,
  today,
}: {
  lanes: DriverLane[];
  days: PlanningDay[];
  drivers: Option[];
  vehicles: Option[];
  today: string;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table gantt">
        <thead>
          <tr>
            <th className="gantt-lane-head">Chauffeur</th>
            {days.map((d) => (
              <th key={d.date} className={d.date === today ? "gantt-today" : undefined}>
                {d.weekday.slice(0, 3)} {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
              </th>
            ))}
            <th>Semaine</th>
          </tr>
        </thead>
        <tbody>
          {lanes.map((lane) => (
            <tr key={lane.key} className={lane.unassigned ? "gantt-unassigned" : undefined}>
              <td className="gantt-lane-head strong-cell">
                {lane.unassigned ? (
                  <>
                    <AlertTriangle size={14} aria-hidden="true" /> {lane.label}
                    <div className="muted-note">{lane.tournees > 0 ? `${lane.tournees} à affecter` : "rien en attente"}</div>
                  </>
                ) : (
                  <>
                    {lane.label}
                    <div className="muted-note">
                      {lane.tournees === 0 ? "disponible toute la semaine" : `${formatNumber(lane.tournees)} tournée(s) · ${formatNumber(lane.hours)} h`}
                    </div>
                  </>
                )}
              </td>
              {lane.cells.map((cell, index) => (
                <td key={days[index].date} className={days[index].date === today ? "gantt-today" : undefined}>
                  {cell.map((t) => {
                    const m = t.profitability;
                    const tone = m.revenue <= 0 ? "" : m.margin_pct < 0 ? "margin-negative" : m.margin_pct < 8 ? "gantt-warn" : "margin-positive";
                    return (
                      <div className="gantt-card" key={t.id}>
                        <div className="week-card-head">
                          <Link href={`/tournees/${t.id}`}>{t.reference}</Link>
                          <StatusPill value={t.status} />
                        </div>
                        <p>{t.name}</p>
                        <p className="muted-note">
                          {t.vehicle_plate ?? "Véhicule ?"} · {formatNumber(t.hours_estimated)} h
                        </p>
                        <p className={tone}>
                          {m.revenue > 0 ? `${formatCurrency(m.margin)} · ${pct(m.margin_pct)}` : "aucun tarif saisi"}
                        </p>
                        {lane.unassigned && !t.billed_invoice_id ? (
                          <form action={assignTournee} className="gantt-assign">
                            <input type="hidden" name="tournee_id" value={t.id} />
                            <select name="driver_id" defaultValue="" aria-label="Chauffeur" required>
                              <option value="">Chauffeur…</option>
                              {drivers.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                            <select name="vehicle_id" defaultValue={t.vehicle_id ?? ""} aria-label="Véhicule">
                              <option value="">Véhicule…</option>
                              {/* Véhicule actuel hors liste active : conservé plutôt que perdu à l'envoi. */}
                              {t.vehicle_id && !vehicles.some((v) => v.id === t.vehicle_id) ? (
                                <option value={t.vehicle_id}>{t.vehicle_plate ?? "Véhicule"} (actuel)</option>
                              ) : null}
                              {vehicles.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                            <button className="compact-button" type="submit" title="Affecter">
                              <UserRoundCheck size={13} aria-hidden="true" />
                            </button>
                          </form>
                        ) : null}
                      </div>
                    );
                  })}
                </td>
              ))}
              <td>
                {lane.tournees > 0 ? (
                  <span className={lane.margin >= 0 ? "margin-positive" : "margin-negative"}>{formatCurrency(lane.margin)}</span>
                ) : (
                  <span className="muted-note">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
