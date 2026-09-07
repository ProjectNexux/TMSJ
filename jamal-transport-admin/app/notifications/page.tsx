import Link from "next/link";
import { BellRing, Check, CheckCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { formatNumber } from "@/lib/format";
import { getNotificationSettings, getNotifications, type NotificationLevel } from "@/lib/notifications";
import { formatDate, parisDateOf } from "@/lib/format";
import { markEverythingRead, markRead, saveNotificationSettings } from "./actions";

export const dynamic = "force-dynamic";

const LEVEL_PILL: Record<NotificationLevel, string> = {
  danger: "Bloquant",
  warning: "A traiter",
  info: "Information",
};

export default async function NotificationsPage() {
  const [feed, settings] = await Promise.all([getNotifications(), getNotificationSettings()]);
  const unreadKeys = feed.items.filter((i) => !i.read).map((i) => i.alert_key);

  return (
    <main className="page">
      <PageHeader eyebrow="Pilotage" title="Centre de notifications">
        {unreadKeys.length > 0 ? (
          <form action={markEverythingRead}>
            <input type="hidden" name="alert_keys" value={unreadKeys.join("|")} />
            <PendingButton className="button secondary" pendingLabel="Marquage…">
              <CheckCheck size={16} aria-hidden="true" />
              Tout marquer comme lu
            </PendingButton>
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
        {feed.items.length === 0 ? (
          <EmptyState
            title="Rien à signaler"
            hint="Conformité, flotte, social, finance et exploitation sont à jour. Les nouvelles alertes apparaîtront ici."
            href="/"
            action="Retour au tableau de bord"
          />
        ) : (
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
              {feed.items.map((n) => (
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
                            <PendingButton className="compact-button" pendingLabel="…">
                              <Check size={14} aria-hidden="true" />
                              Marquer lue
                            </PendingButton>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Recevoir les alertes hors de l&apos;application</h2>
            <p>
              Chaque matin, les nouvelles alertes partent par email et, pour les bloquantes, par SMS. Une alerte n&apos;est
              envoyée qu&apos;une fois — elle repart si la situation change.
              {settings.last_dispatch_at ? ` Dernier envoi : ${formatDate(parisDateOf(settings.last_dispatch_at))}.` : ""}
            </p>
          </div>
        </div>
        <form action={saveNotificationSettings} className="form-grid">
          <div className="field">
            <label htmlFor="email_to">Adresses email (séparées par des virgules)</label>
            <input id="email_to" name="email_to" defaultValue={settings.email_to} placeholder="jamal@…, exploitation@…" />
          </div>
          <div className="field">
            <label htmlFor="sms_to">Numéros SMS (format +33…)</label>
            <input id="sms_to" name="sms_to" defaultValue={settings.sms_to} placeholder="+33612345678" />
          </div>
          <div className="field">
            <label>
              <input type="checkbox" name="send_email" defaultChecked={settings.send_email} /> Envoyer par email
            </label>
          </div>
          <div className="field">
            <label>
              <input type="checkbox" name="send_sms" defaultChecked={settings.send_sms} /> Envoyer par SMS
            </label>
            <label className="muted-note">
              <input type="checkbox" name="sms_danger_only" value="on" defaultChecked={settings.sms_danger_only} />{" "}
              SMS uniquement pour les alertes bloquantes (recommandé)
            </label>
          </div>
          <div className="full">
            <PendingButton pendingLabel="Enregistrement…">Enregistrer</PendingButton>
          </div>
        </form>
        <p className="muted-note">
          L&apos;envoi réel nécessite les clés RESEND_API_KEY / RESEND_FROM (email) et TWILIO_* (SMS) dans la configuration du
          serveur. Sans elles, les réglages sont conservés et rien ne part.
        </p>
      </section>
    </main>
  );
}
