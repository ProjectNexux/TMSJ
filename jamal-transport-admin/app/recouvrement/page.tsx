import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { AlertTriangle, Mail, Save, Send } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatCurrencyExact, formatDate, formatNumber, parisDateOf } from "@/lib/format";
import {
  getClientTerms,
  getReceivables,
  reminderTemplate,
  summarize,
  type ReminderLevel,
} from "@/lib/recouvrement";
import { logReminder, saveClientPaymentTerms } from "./actions";

export const dynamic = "force-dynamic";

const LEVEL_LABEL: Record<number, string> = {
  0: "Jamais relancée",
  1: "Relance 1",
  2: "Relance 2",
  3: "Mise en demeure",
};

export default async function RecouvrementPage() {
  await financePageGuard();
  const rows = await getReceivables();
  const summary = summarize(rows);
  const clients = await getClientTerms(rows);
  const maxBucket = summary.buckets.reduce((max, b) => Math.max(max, b.amount), 0);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Recouvrement">
        <Link href="/facturation" className="button secondary">
          Voir les factures
        </Link>
      </PageHeader>

      <section className="stat-grid" aria-label="Indicateurs de recouvrement">
        <StatCard
          label="Encours client"
          value={formatCurrencyExact(summary.total_open)}
          detail={`${formatNumber(summary.count_open)} facture(s) envoyée(s) non encaissée(s)`}
          tone="blue"
        />
        <StatCard
          label="Impayé échu"
          value={formatCurrencyExact(summary.total_overdue)}
          detail={`${formatNumber(summary.count_overdue)} facture(s) en retard`}
          tone={summary.total_overdue > 0 ? "red" : "green"}
        />
        <StatCard
          label="Retard moyen"
          value={`${summary.average_delay.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} j`}
          detail="Moyenne pondérée par le montant"
          tone={summary.average_delay > 15 ? "orange" : "neutral"}
        />
        <StatCard
          label="À relancer aujourd'hui"
          value={formatNumber(summary.to_relaunch)}
          detail="Selon l'escalade 1 → 2 → mise en demeure"
          tone={summary.to_relaunch > 0 ? "orange" : "green"}
        />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Balance âgée</h2>
            <p>Répartition de l'encours par ancienneté — au-delà de 90 jours, le recouvrement amiable devient rare</p>
          </div>
        </div>
        <div className="bar-list">
          {summary.buckets.map((b) => (
            <div className="bar-row" key={b.bucket}>
              <span className="bar-label">{b.label}</span>
              <span className="bar-track">
                <span
                  className={b.bucket === "non_echu" ? "bar-fill green" : "bar-fill"}
                  style={{ width: maxBucket > 0 ? `${(b.amount / maxBucket) * 100}%` : "0%" }}
                />
              </span>
              <span className="bar-value">
                {formatCurrencyExact(b.amount)} · {formatNumber(b.count)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <AlertTriangle size={16} aria-hidden="true" /> Échéancier et relances
            </h2>
            <p>
              Chaque facture ouverte, son retard, la dernière relance et le niveau conseillé. Le texte est prêt à copier
              dans ta messagerie ; enregistre ensuite la relance pour la tracer.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Facture</th>
                <th>Client</th>
                <th>Société</th>
                <th>Échéance</th>
                <th>Retard</th>
                <th>Montant TTC</th>
                <th>Dernière relance</th>
                <th>Action conseillée</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="muted-note">
                    Aucune facture envoyée en attente de paiement — l'encours est à zéro.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const template = reminderTemplate(r, (r.next_level ?? Math.min(3, r.last_reminder_level + 1) ?? 1) as ReminderLevel);
                  const mailto =
                    r.client_email
                      ? `mailto:${encodeURIComponent(r.client_email)}?subject=${encodeURIComponent(template.subject)}&body=${encodeURIComponent(template.body)}`
                      : null;

                  return (
                    <tr key={r.invoice_id}>
                      <td className="strong-cell">
                        <Link href={`/facturation/${r.invoice_id}`}>{r.invoice_number}</Link>
                        <br />
                        <span className="muted-note">Émise le {formatDate(r.issue_date)}</span>
                      </td>
                      <td>
                        {r.client_name}
                        <br />
                        <span className="muted-note">{r.client_email ?? "Pas d'email renseigné"}</span>
                      </td>
                      <td>{r.company_name}</td>
                      <td>
                        {formatDate(r.effective_due_date)}
                        <br />
                        <span className="muted-note">
                          {r.due_date_inferred
                            ? `déduite du délai de ${r.payment_terms_days} j`
                            : `${r.payment_terms_days} j contractuels`}
                        </span>
                      </td>
                      <td className={r.days_overdue > 0 ? "margin-negative" : "margin-positive"}>
                        {r.days_overdue > 0 ? `${formatNumber(r.days_overdue)} j` : `dans ${formatNumber(-r.days_overdue)} j`}
                      </td>
                      <td>{formatCurrencyExact(r.total_ttc)}</td>
                      <td>
                        {LEVEL_LABEL[r.last_reminder_level] ?? "—"}
                        {r.last_reminder_at ? (
                          <>
                            <br />
                            {/* Date Paris : la même base que le calcul de l'escalade. */}
                            <span className="muted-note">{formatDate(parisDateOf(r.last_reminder_at))}</span>
                          </>
                        ) : null}
                      </td>
                      <td>
                        {r.next_level === null ? (
                          <span className="muted-note">{r.next_level_reason}</span>
                        ) : (
                          <details>
                            <summary>
                              <StatusPill value={r.next_level === 3 ? "Mise en demeure" : `Relance ${r.next_level}`} />{" "}
                              {template.title}
                            </summary>
                            <p className="muted-note">{r.next_level_reason}</p>
                            <p className="strong-cell">{template.subject}</p>
                            <textarea readOnly rows={12} defaultValue={template.body} aria-label="Texte de relance" />
                            <div className="panel-actions">
                              {mailto ? (
                                <a className="button secondary" href={mailto}>
                                  <Mail size={14} aria-hidden="true" />
                                  Ouvrir dans la messagerie
                                </a>
                              ) : null}
                            </div>
                            <form action={logReminder} className="inline-form">
                              <input type="hidden" name="invoice_id" value={r.invoice_id} />
                              <input type="hidden" name="level" value={r.next_level} />
                              <label className="muted-note" htmlFor={`canal-${r.invoice_id}`}>
                                Canal
                              </label>
                              <select id={`canal-${r.invoice_id}`} name="channel" defaultValue="email">
                                <option value="email">Email</option>
                                <option value="téléphone">Téléphone</option>
                                <option value="courrier">Courrier</option>
                                <option value="LRAR">Lettre recommandée</option>
                              </select>
                              <input name="note" placeholder="Note (réponse du client…)" />
                              <button className="compact-button" type="submit">
                                <Send size={14} aria-hidden="true" />
                                Relance envoyée
                              </button>
                            </form>
                            {r.reminders.length > 0 ? (
                              <p className="muted-note">
                                Historique :{" "}
                                {r.reminders
                                  .map((h) => `n°${h.level} ${formatDate(parisDateOf(h.sent_at))} (${h.channel})`)
                                  .join(" · ")}
                              </p>
                            ) : null}
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Délais de paiement par client</h2>
            <p>
              Le délai contractuel fixe l'échéance des factures générées ensuite. En transport de marchandises, il est
              plafonné à 30 jours.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Contact</th>
                <th>Encours</th>
                <th>Dont échu</th>
                <th>Délai contractuel</th>
              </tr>
            </thead>
            <tbody>
              {clients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted-note">Aucun client enregistré.</td>
                </tr>
              ) : (
                clients.map((c) => (
                  <tr key={c.id}>
                    <td className="strong-cell">{c.name}</td>
                    <td>
                      {c.contact_name ?? "—"}
                      <br />
                      <span className="muted-note">{c.email ?? "Pas d'email"}</span>
                    </td>
                    <td>{formatCurrencyExact(c.open_amount)}</td>
                    <td className={c.overdue_amount > 0 ? "margin-negative" : "margin-positive"}>
                      {formatCurrencyExact(c.overdue_amount)}
                    </td>
                    <td>
                      <form action={saveClientPaymentTerms} className="inline-form">
                        <input type="hidden" name="client_id" value={c.id} />
                        <label className="muted-note" htmlFor={`delai-${c.id}`}>
                          Jours
                        </label>
                        <input
                          id={`delai-${c.id}`}
                          name="payment_terms_days"
                          type="number"
                          min="0"
                          max="30"
                          step="1"
                          defaultValue={c.payment_terms_days}
                        />
                        <button className="compact-button" type="submit">
                          <Save size={14} aria-hidden="true" />
                          Enregistrer
                        </button>
                      </form>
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
