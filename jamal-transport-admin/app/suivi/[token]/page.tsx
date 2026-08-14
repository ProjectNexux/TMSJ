import { notFound } from "next/navigation";
import { CheckCircle2, Circle, MapPin, Truck, XCircle } from "lucide-react";
import { DELIVERY_STEPS, getTrackingByToken } from "@/lib/tracking";

export const dynamic = "force-dynamic";

function formatWhen(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

export default async function TrackingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTrackingByToken(token);
  if (!t) notFound();

  return (
    <main className="tracking-screen">
      <div className="tracking-card">
        <header className="tracking-head">
          <span className="tracking-logo"><Truck size={20} aria-hidden="true" /></span>
          <div>
            <h1>Suivi de votre livraison</h1>
            <p>Référence {t.reference}</p>
          </div>
        </header>

        <div className={t.failed ? "tracking-status failed" : "tracking-status"}>
          {t.failed ? <XCircle size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
          <strong>{t.status_label}</strong>
          {t.delivered_at ? <span>le {formatWhen(t.delivered_at)}</span> : null}
        </div>

        {!t.failed ? (
          <ol className="tracking-steps">
            {DELIVERY_STEPS.map((step, index) => (
              <li key={step.key} className={index <= t.step_index ? "done" : ""}>
                {index <= t.step_index ? <CheckCircle2 size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
                <span>{step.label}</span>
              </li>
            ))}
          </ol>
        ) : null}

        <dl className="tracking-info">
          <div><dt>Enlèvement</dt><dd>{t.pickup_city}</dd></div>
          <div><dt>Livraison</dt><dd>{t.delivery_city}</dd></div>
          <div><dt>Date prévue</dt><dd>{t.scheduled_date}{t.scheduled_time ? ` · ${t.scheduled_time}` : ""}</dd></div>
          {t.eta ? <div><dt>Arrivée estimée</dt><dd>{formatWhen(t.eta)}</dd></div> : null}
        </dl>

        {t.position ? (
          <p className="tracking-position">
            <MapPin size={14} aria-hidden="true" />
            Véhicule en route · position mise à jour {formatWhen(t.position.at)}
            <a
              href={`https://www.openstreetmap.org/?mlat=${t.position.lat}&mlon=${t.position.lng}#map=13/${t.position.lat}/${t.position.lng}`}
              target="_blank"
              rel="noreferrer"
            >
              Voir sur la carte
            </a>
          </p>
        ) : null}

        {t.events.length > 0 ? (
          <div className="tracking-events">
            <h2>Historique</h2>
            <ul>
              {t.events.map((e, i) => (
                <li key={`${e.at}-${i}`}><span>{formatWhen(e.at)}</span> {e.label}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="tracking-footer">Ce lien de suivi est personnel — ne le partagez qu'avec les personnes concernées.</p>
      </div>
    </main>
  );
}
