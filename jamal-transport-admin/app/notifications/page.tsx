import Link from "next/link";
import { BellRing, Check, CheckCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatNumber } from "@/lib/format";
import { getNotifications, type NotificationLevel } from "@/lib/notifications";
import { markEverythingRead, markRead } from "./actions";

export const dynamic = "force-dynamic";

const LEVEL_PILL: Record<NotificationLevel, string> = {
  danger: "Bloquant",
  warning: "A traiter",
  info: "Information",
};

export default async function NotificationsPage() {
  const feed = await getNotifications();
  const unreadKeys = feed.items.filter((i) => !i.read).map((i) => i.alert_key);

  return (
    <main className="page">
      <PageHeader eyebrow="Pilotage" title="Centre de notifications">
        {unreadKeys.length > 0 ? (
          <form action={markEverythingRead}>
            <input type="hidden" name="alert_keys" value={unreadKeys.join("|")} />
            <button className="button secondary" type="submit">
              <CheckCheck size={16} aria-hidden="true" />
              Tout marquer comme lu
            </button>
          </form>
        ) : null}
      </PageHeader>

      <section className="stat-grid" aria-label="Synthèse des alertes">
        <StatCard
          label="Non lues"
          value={formatNumber(feed.unread)}
          detail="Signaux en attente d'action"
          tone={feed.unread > 0 ? "orange" : "green"}
        />
        <StatCard
          label="Bloquantes"
          value={formatNumber(feed.danger)}
          detail="Risque réglementaire ou financier immédiat"
          tone={feed.danger > 0 ? "red" : "green"}
        />
        <StatCard label="Total suivi" value={formatNumber(feed.items.length)} detail="Tous domaines confondus" tone="blue" />
        <StatCard
          label="Domaines"
          value={formatNumber(new Set(feed.items.map((i) => i.domain)).size)}
          detail="Conformité, flotte, social, finance, exploitation"
          tone="neutral"
        />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <BellRing size={16} aria-hidden="true" /> Tout ce qui demande une action
            </h2>
            <p>
              Une alerte marquée comme lue réapparaît si la situation évolue (nouvelle échéance, retard aggravé) — rien
              ne se masque définitivement.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Gravité</th>
                <th>Domaine</th>
                <th>Alerte</th>
                <th>Détail</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {feed.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted-note">
                    Rien à signaler — conformité, flotte, social et finance sont à jour.
                  </td>
                </tr>
              ) : (
                feed.items.map((n) => (
                  <tr key={n.alert_key} className={n.read ? "muted" : undefined}>
                    <td>
                      <StatusPill value={LEVEL_PILL[n.level]} />
                    </td>
                    <td>{n.domain}</td>
                    <td className="strong-cell">{n.title}</td>
                    <td>{n.detail}</td>
                    <td>
                      <div className="panel-actions">
                        <Link href={n.href} className="compact-button">
                          Traiter
                        </Link>
                        {n.read ? (
                          <span className="muted-note">Lue</span>
                        ) : (
                          <form action={markRead}>
                            <input type="hidden" name="alert_key" value={n.alert_key} />
                            <button className="compact-button" type="submit">
                              <Check size={14} aria-hidden="true" />
                              Marquer lue
                            </button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
