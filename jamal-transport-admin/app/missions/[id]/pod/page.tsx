import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { StatusPill } from "@/components/status-pill";
import { formatDate } from "@/lib/format";
import { getMissionPod } from "@/lib/pod";
import { requireUser } from "@/lib/session";
import { getScope, getWorkspace } from "@/lib/workspace";
import { findInScope } from "@/lib/scope";

export const dynamic = "force-dynamic";

function when(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * Preuve de livraison, vue exploitation : ce qu'on envoie au client qui
 * conteste, ou qu'on imprime pour le dossier. Tout vient du portail chauffeur,
 * rien n'est ressaisi.
 */
export default async function MissionPodPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const ws = await getWorkspace();
  const scope = await getScope();
  // Une mission hors périmètre n'existe pas pour ce compte (même schéma que
  // l'état des lieux d'une tournée).
  const inScope = await findInScope("missions", id, ws, scope);
  if (!inScope) notFound();
  const view = await getMissionPod(id);
  if (!view) notFound();
  const { mission, pod, photos, barcodes, events } = view;

  return (
    <main className="page">
      <div className="page-header no-print">
        <div>
          <span className="eyebrow">Exploitation · Mission {mission.reference}</span>
          <h1>Preuve de livraison</h1>
        </div>
        <div className="page-actions">
          <Link href="/missions" className="button secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            Missions
          </Link>
          {mission.tracking_token ? (
            <a href={`/suivi/${mission.tracking_token}`} target="_blank" rel="noreferrer" className="button secondary">
              Vue client
            </a>
          ) : null}
          <PrintButton />
        </div>
      </div>

      <section className="panel invoice-sheet">
        <div className="invoice-head">
          <div>
            <h2>
              {mission.reference} · {mission.pickup_city} → {mission.delivery_city}
            </h2>
            <p className="muted-note">
              {mission.company_name ?? ""}
              {mission.client_name ? ` · pour ${mission.client_name}` : ""}
              {mission.cargo_description ? ` · ${mission.cargo_description}` : ""}
            </p>
          </div>
          <div className="invoice-meta">
            <div>
              <dt>Prévue le</dt>
              <dd>
                {formatDate(mission.scheduled_date)}
                {mission.scheduled_time ? ` · ${mission.scheduled_time}` : ""}
              </dd>
            </div>
            <div>
              <dt>Chauffeur</dt>
              <dd>{mission.driver_name ?? "—"}</dd>
            </div>
            <div>
              <dt>Véhicule</dt>
              <dd>{mission.vehicle_plate ?? "—"}</dd>
            </div>
            <div>
              <dt>État</dt>
              <dd>
                <StatusPill value={mission.status} />
              </dd>
            </div>
          </div>
        </div>

        {!pod ? (
          <p className="muted-note">
            Aucune preuve enregistrée pour cette mission — le chauffeur ne l&apos;a pas encore validée depuis son
            téléphone.
          </p>
        ) : (
          <section className="grid-2">
            <div>
              <h3>Réception</h3>
              <dl className="tracking-info">
                <div>
                  <dt>Résultat</dt>
                  <dd>
                    <StatusPill value={pod.result === "refuse" ? "Echec" : "Livree"} /> {pod.result_label}
                  </dd>
                </div>
                <div>
                  <dt>Réceptionné par</dt>
                  <dd>{pod.receiver_name ?? "—"}</dd>
                </div>
                <div>
                  <dt>Le</dt>
                  <dd>{when(pod.created_at)}</dd>
                </div>
                {pod.lat !== null && pod.lng !== null ? (
                  <div>
                    <dt>Position</dt>
                    <dd>
                      <MapPin size={12} aria-hidden="true" /> {pod.lat.toFixed(5)}, {pod.lng.toFixed(5)}{" "}
                      <a
                        className="no-print"
                        href={`https://www.openstreetmap.org/?mlat=${pod.lat}&mlon=${pod.lng}#map=16/${pod.lat}/${pod.lng}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        (carte)
                      </a>
                    </dd>
                  </div>
                ) : null}
                {pod.reserves ? (
                  <div>
                    <dt>Réserves</dt>
                    <dd className="margin-negative">{pod.reserves}</dd>
                  </div>
                ) : null}
                {barcodes.length > 0 ? (
                  <div>
                    <dt>Colis scannés</dt>
                    <dd>{barcodes.map((b) => <code key={b} style={{ marginRight: 8 }}>{b}</code>)}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
            <div>
              <h3>Signature</h3>
              {pod.signature_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={pod.signature_url} alt="Signature du réceptionnaire" className="pod-signature-img" />
              ) : (
                <p className="muted-note">{pod.result === "refuse" ? "Pas de signature : livraison refusée." : "Aucune signature enregistrée."}</p>
              )}
            </div>
          </section>
        )}

        {photos.length > 0 ? (
          <>
            <h3>Photos</h3>
            <div className="pod-gallery">
              {photos.map((p) =>
                p.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <a key={p.id} href={p.url} target="_blank" rel="noreferrer">
                    <img src={p.url} alt={p.file_name} />
                  </a>
                ) : null
              )}
            </div>
          </>
        ) : null}

        <h3>Chronologie</h3>
        {events.length === 0 ? (
          <p className="muted-note">Aucune étape enregistrée.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Quand</th>
                  <th>Étape</th>
                  <th>Précision</th>
                  <th>Position</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e, i) => (
                  <tr key={`${e.at}-${i}`}>
                    <td>{when(e.at)}</td>
                    <td className="strong-cell">{e.label}</td>
                    <td>{e.failure_reason ?? ""}</td>
                    <td className="muted-note">
                      {e.lat !== null && e.lng !== null ? `${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="invoice-footer">
          Preuve établie depuis l&apos;application chauffeur, horodatée et géolocalisée au moment de la remise.
        </p>
      </section>
    </main>
  );
}
