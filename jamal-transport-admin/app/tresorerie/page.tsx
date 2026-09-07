import { deleteCashAccount, deleteCashForecast, deleteCashTransaction } from "@/app/actions";
import { DeleteButton } from "@/components/delete-button";
import { financePageGuard } from "@/lib/session";
import { Check, Plus } from "lucide-react";
import { createCashAccount, createCashForecast, createCashTransaction, markForecastDone, setDefaultCashAccount } from "./actions";
import { PendingButton } from "@/app/facturation/pending-button";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { currentPeriod, formatCurrency, formatDate, formatNumber } from "@/lib/format";
import {
  CASH_CATEGORIES_IN,
  CASH_CATEGORIES_OUT,
  getCashAccounts,
  getCashTransactions,
  getForecast,
  treasurySummary,
  weeklyProjection,
} from "@/lib/treasury";

export const dynamic = "force-dynamic";

export default async function TreasuryPage() {
  await financePageGuard();
  const month = currentPeriod();
  const [accounts, transactions, forecast] = await Promise.all([getCashAccounts(), getCashTransactions(), getForecast()]);
  const summary = treasurySummary(accounts, transactions, forecast, month);
  const projection = weeklyProjection(accounts, forecast);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Trésorerie" />

      <section className="stat-grid" aria-label="Indicateurs trésorerie">
        <StatCard label="Solde total" value={formatCurrency(summary.total_balance)} detail={`${formatNumber(accounts.length)} compte(s)`} tone="blue" />
        <StatCard label="Encaissements (mois)" value={formatCurrency(summary.month_in)} detail={month} tone="green" />
        <StatCard label="Décaissements (mois)" value={formatCurrency(Math.abs(summary.month_out))} detail={month} tone="orange" />
        <StatCard
          label="Solde prévisionnel J+30"
          value={formatCurrency(summary.projected_30d)}
          detail="Solde + prévisions à 30 jours"
          tone={summary.projected_30d >= 0 ? "green" : "red"}
        />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Comptes bancaires</h2>
              <p>Soldes mis à jour à chaque mouvement</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr><th>Compte</th><th>Banque</th><th>Solde</th><th>Par défaut</th></tr>
              </thead>
              <tbody>
                {accounts.length === 0 ? (
                  <tr><td colSpan={4}>Aucun compte — ajoute le premier ci-dessous</td></tr>
                ) : (
                  accounts.map((account) => (
                    <tr key={account.id}>
                      <td className="strong-cell">{account.name}</td>
                      <td>{account.bank ?? "—"}</td>
                      <td className={account.balance >= 0 ? "margin-positive" : "margin-negative"}>
                        {formatCurrency(account.balance)}
                      </td>
                      <td>
                        {account.is_default ? (
                          <span className="muted-note">Compte par défaut</span>
                        ) : (
                          // Un seul compte par défaut : le choisir retire le statut à l'autre
                          <form action={setDefaultCashAccount}>
                            <input type="hidden" name="id" value={account.id} />
                            <PendingButton className="button ghost" pendingLabel="…">Définir par défaut</PendingButton>
                          </form>
                        )}
                        {/* Refusée dès qu'un mouvement ou un encaissement s'y rattache. */}
                        <DeleteButton action={deleteCashAccount} id={account.id} quoi={`le compte « ${account.name} »`} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <form action={createCashAccount} className="form-grid">
            <div className="field">
              <label htmlFor="acc_name">Nom du compte</label>
              <input id="acc_name" name="name" required />
            </div>
            <div className="field">
              <label htmlFor="acc_bank">Banque</label>
              <input id="acc_bank" name="bank" />
            </div>
            <div className="field">
              <label htmlFor="acc_balance">Solde initial (€)</label>
              <input id="acc_balance" name="balance" type="number" step="0.01" defaultValue={0} />
            </div>
            <div className="field">
              <label htmlFor="acc_default">Compte par défaut</label>
              <select id="acc_default" name="is_default" defaultValue="">
                <option value="">Non</option>
                <option value="1">Oui</option>
              </select>
            </div>
            <div className="full">
              <PendingButton pendingLabel="Ajout…"><Plus size={16} aria-hidden="true" />Ajouter le compte</PendingButton>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Saisir un mouvement</h2>
              <p>Réalisé (impacte le solde) — les encaissements de factures payées arrivent tout seuls</p>
            </div>
          </div>
          <form action={createCashTransaction} className="form-grid">
            <div className="field">
              <label htmlFor="tx_label">Libellé</label>
              <input id="tx_label" name="label" required />
            </div>
            <div className="field">
              <label htmlFor="tx_direction">Sens</label>
              <select id="tx_direction" name="direction" defaultValue="out">
                <option value="in">Entrée</option>
                <option value="out">Sortie</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tx_category">Catégorie</label>
              <select id="tx_category" name="category" defaultValue="Carburant">
                <optgroup label="Entrées">
                  {CASH_CATEGORIES_IN.map((c) => <option key={c}>{c}</option>)}
                </optgroup>
                <optgroup label="Sorties">
                  {CASH_CATEGORIES_OUT.map((c) => <option key={c}>{c}</option>)}
                </optgroup>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tx_amount">Montant (€)</label>
              <input id="tx_amount" name="amount" type="number" step="0.01" min="0" required />
            </div>
            <div className="field">
              <label htmlFor="tx_date">Date</label>
              <input id="tx_date" name="date" type="date" required />
            </div>
            <div className="field">
              <label htmlFor="tx_account">Compte</label>
              <select id="tx_account" name="account_id" defaultValue={accounts[0]?.id ?? ""}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            <div className="full">
              <PendingButton pendingLabel="Enregistrement…"><Plus size={16} aria-hidden="true" />Enregistrer</PendingButton>
            </div>
          </form>

          <div className="panel-header">
            <div>
              <h2>Ajouter une prévision</h2>
              <p>Dépense ou recette attendue (salaires, URSSAF, loyer…)</p>
            </div>
          </div>
          <form action={createCashForecast} className="form-grid">
            <div className="field">
              <label htmlFor="fc_label">Libellé</label>
              <input id="fc_label" name="label" required />
            </div>
            <div className="field">
              <label htmlFor="fc_direction">Sens</label>
              <select id="fc_direction" name="direction" defaultValue="out">
                <option value="in">Entrée</option>
                <option value="out">Sortie</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="fc_category">Catégorie</label>
              <select id="fc_category" name="category" defaultValue="Salaires">
                <optgroup label="Entrées">
                  {CASH_CATEGORIES_IN.map((c) => <option key={c}>{c}</option>)}
                </optgroup>
                <optgroup label="Sorties">
                  {CASH_CATEGORIES_OUT.map((c) => <option key={c}>{c}</option>)}
                </optgroup>
              </select>
            </div>
            <div className="field">
              <label htmlFor="fc_amount">Montant (€)</label>
              <input id="fc_amount" name="amount" type="number" step="0.01" min="0" required />
            </div>
            <div className="field">
              <label htmlFor="fc_date">Date attendue</label>
              <input id="fc_date" name="expected_date" type="date" required />
            </div>
            <div className="full">
              <button className="button secondary" type="submit"><Plus size={16} aria-hidden="true" />Ajouter la prévision</button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Échéancier prévisionnel</h2>
            <p>Prévisions manuelles + factures en attente d'encaissement (auto, à l'échéance)</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Date attendue</th><th>Libellé</th><th>Catégorie</th><th>Montant</th><th>Source</th><th>Action</th></tr>
            </thead>
            <tbody>
              {forecast.length === 0 ? (
                <tr><td colSpan={6}>Aucune prévision</td></tr>
              ) : (
                forecast.map((item) => (
                  <tr key={item.id}>
                    <td>{formatDate(item.expected_date)}</td>
                    <td className="strong-cell">{item.label}</td>
                    <td>{item.category}</td>
                    <td className={item.amount >= 0 ? "margin-positive" : "margin-negative"}>
                      {formatCurrency(item.amount)}
                    </td>
                    <td><span className="muted-note">{item.auto ? "Auto (facture)" : "Manuel"}</span></td>
                    <td>
                      {item.auto ? (
                        <span className="muted-note">via Facturation</span>
                      ) : (
                        <form action={markForecastDone}>
                          <input type="hidden" name="id" value={item.id} />
                          <PendingButton className="button ghost" pendingLabel="…" title="Marquer comme réalisé">
                            <Check size={14} aria-hidden="true" /> Réalisé
                          </PendingButton>
                        </form>
                      )}
                      {item.auto ? null : (
                        <DeleteButton action={deleteCashForecast} id={item.id} quoi={`la prévision « ${item.label} »`} />
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Projection 13 semaines</h2>
            <p>Solde projeté = solde actuel + entrées − sorties prévues, semaine par semaine</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Semaine du</th><th>Entrées prévues</th><th>Sorties prévues</th><th>Solde projeté</th></tr>
            </thead>
            <tbody>
              {projection.map((bucket) => (
                <tr key={bucket.week_start}>
                  <td>{formatDate(bucket.week_start)}</td>
                  <td className="margin-positive">{bucket.inflow ? formatCurrency(bucket.inflow) : "—"}</td>
                  <td className="margin-negative">{bucket.outflow ? formatCurrency(bucket.outflow) : "—"}</td>
                  <td className={bucket.projected_balance >= 0 ? "margin-positive" : "margin-negative"}>
                    {formatCurrency(bucket.projected_balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Derniers mouvements</h2>
            <p>Réalisés — manuels et encaissements automatiques de factures</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Date</th><th>Libellé</th><th>Catégorie</th><th>Compte</th><th>Montant</th><th aria-label="Actions"></th></tr>
            </thead>
            <tbody>
              {transactions.length === 0 ? (
                <tr><td colSpan={6}>Aucun mouvement</td></tr>
              ) : (
                transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td>{formatDate(tx.date)}</td>
                    <td className="strong-cell">
                      {tx.label}
                      {tx.source === "invoice" ? <span className="muted-note"> · auto</span> : null}
                    </td>
                    <td>{tx.category}</td>
                    <td>{tx.account_name ?? "—"}</td>
                    <td className={tx.amount >= 0 ? "margin-positive" : "margin-negative"}>
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="num">
                      {/* Un mouvement « auto » reflète une facture encaissée :
                          le serveur refuse de l'effacer ici. */}
                      {tx.source === "invoice" ? (
                        <span className="muted-note">via Facturation</span>
                      ) : (
                        <DeleteButton action={deleteCashTransaction} id={tx.id} quoi={`le mouvement « ${tx.label} »`} />
                      )}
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
