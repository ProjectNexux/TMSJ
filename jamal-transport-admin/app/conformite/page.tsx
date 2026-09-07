import Link from "next/link";
import { BadgeCheck, FilePlus2, Save, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill, categoryLabel, statusLabel } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import { ATTESTATION_KINDS, LICENCE_KINDS, WARNING_DAYS, getCompliance, type ExpiryStatus } from "@/lib/conformite";
import { getCompanyThresholds } from "@/lib/analytics";
import { modulePageGuard } from "@/lib/session";
import { assignLotiCopies, saveContractorAttestation, saveLicence, saveVehicleLotiCopy } from "./actions";

export const dynamic = "force-dynamic";

function Deadline({ status, date, daysLeft }: { status: ExpiryStatus; date: string | null; daysLeft: number | null }) {
  return (
    <>
      <StatusPill value={status} />
      <br />
      <span className="muted-note">
        {date ? formatDate(date) : "Date non renseignée"}
        {daysLeft !== null ? (daysLeft >= 0 ? ` · dans ${formatNumber(daysLeft)} j` : ` · depuis ${formatNumber(-daysLeft)} j`) : ""}
      </span>
    </>
  );
}

export default async function ConformitePage() {
  await modulePageGuard("conformite");
  const [data, companies] = await Promise.all([getCompliance(), getCompanyThresholds()]);
  const { summary } = data;

  return (
    <main className="page">
      <PageHeader eyebrow="Réglementaire" title="Conformité transport">
        <Link href="/notifications" className="button secondary">
          Centre de notifications
        </Link>
      </PageHeader>

      <section className="stat-grid" aria-label="Indicateurs de conformité">
        <StatCard
          label="Points bloquants"
          value={formatNumber(summary.blocking)}
          detail="Pièces expirées ou absentes — risque immédiat"
          tone={summary.blocking > 0 ? "red" : "green"}
        />
        <StatCard
          label="À renouveler"
          value={formatNumber(summary.warning)}
          detail={`Échéances sous ${WARNING_DAYS} jours`}
          tone={summary.warning > 0 ? "orange" : "green"}
        />
        <StatCard
          label="Véhicules non conformes"
          value={formatNumber(summary.vehicles_non_compliant)}
          detail={`${formatNumber(summary.vehicles_without_copy)} sans copie conforme · ${formatNumber(summary.vehicles_expired_checks)} CT ou assurance non à jour`}
          tone={summary.vehicles_non_compliant > 0 ? "red" : "green"}
        />
        <StatCard
          label="Sous-traitants sans vigilance"
          value={formatNumber(summary.contractors_without_vigilance)}
          detail="Responsabilité solidaire URSSAF engagée"
          tone={summary.contractors_without_vigilance > 0 ? "red" : "green"}
        />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <BadgeCheck size={16} aria-hidden="true" /> Licences de transport
            </h2>
            <p>
              Une licence par société, une copie conforme par véhicule exploité. Le nombre de copies conformes plafonne
              la flotte que l'entreprise peut faire rouler.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Société</th>
                <th>Type</th>
                <th>Numéro</th>
                <th>Délivrée le</th>
                <th>Validité</th>
                <th>Couverture flotte</th>
              </tr>
            </thead>
            <tbody>
              {data.licences.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted-note">
                    Aucune licence enregistrée — ajoute-la ci-dessous, c'est le titre qui autorise l'activité.
                  </td>
                </tr>
              ) : (
                data.licences.map((l) => (
                  <tr key={l.id}>
                    <td className="strong-cell">{l.company_name}</td>
                    <td>{l.kind}</td>
                    <td>{l.licence_number}</td>
                    <td>{formatDate(l.issued_on)}</td>
                    <td>
                      <Deadline status={l.status} date={l.expires_on} daysLeft={l.days_left} />
                    </td>
                    <td className={l.vehicles_covered < l.vehicles_total ? "margin-negative" : "margin-positive"}>
                      {formatNumber(l.vehicles_covered)} / {formatNumber(l.vehicles_total)} véhicules en service
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="inner-panel">
          <h3>Ajouter ou mettre à jour une licence</h3>
          <form action={saveLicence} className="form-grid">
            <div className="field">
              <label htmlFor="lic_company">Société</label>
              <select id="lic_company" name="company_id" required>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="lic_kind">Type</label>
              <select id="lic_kind" name="kind" defaultValue="Marchandises">
                {LICENCE_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="lic_number">Numéro de licence</label>
              <input id="lic_number" name="licence_number" required />
            </div>
            <div className="field">
              <label htmlFor="lic_issued">Délivrée le</label>
              <input id="lic_issued" name="issued_on" type="date" />
            </div>
            <div className="field">
              <label htmlFor="lic_expires">Valable jusqu'au</label>
              <input id="lic_expires" name="expires_on" type="date" />
            </div>
            <div className="field full">
              <label htmlFor="lic_notes">Notes</label>
              <input id="lic_notes" name="notes" placeholder="Nombre de copies conformes accordées, DREAL de rattachement…" />
            </div>
            <div className="full">
              <button className="button" type="submit">
                <FilePlus2 size={16} aria-hidden="true" />
                Enregistrer la licence
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Couverture de la flotte en copies conformes</h2>
            <p>
              La DREAL délivre les copies conformes numérotées avec la licence. Saisis ici celles que tu détiens : elles
              sont affectées dans l'ordre des plaques aux véhicules qui n'en ont pas encore, sans jamais écraser une
              copie déjà enregistrée.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Société</th>
                <th>Véhicules en service</th>
                <th>Sans copie conforme</th>
                <th>Enregistrer les copies détenues</th>
              </tr>
            </thead>
            <tbody>
              {data.gaps.map((g) => (
                <tr key={g.company_id}>
                  <td className="strong-cell">{g.company_name}</td>
                  <td>{formatNumber(g.in_service)}</td>
                  <td className={g.without_copy > 0 ? "margin-negative" : "margin-positive"}>
                    {g.without_copy > 0 ? formatNumber(g.without_copy) : "Flotte couverte"}
                  </td>
                  <td>
                    {g.without_copy === 0 ? (
                      <span className="muted-note">Rien à faire</span>
                    ) : (
                      <form action={assignLotiCopies} className="inline-form">
                        <input type="hidden" name="company_id" value={g.company_id} />
                        <label className="muted-note" htmlFor={`pfx-${g.company_id}`}>Préfixe</label>
                        <input id={`pfx-${g.company_id}`} name="prefix" defaultValue="CC" />
                        <label className="muted-note" htmlFor={`start-${g.company_id}`}>N° départ</label>
                        <input
                          id={`start-${g.company_id}`}
                          name="start_number"
                          type="number"
                          min="1"
                          max="9999"
                          defaultValue={g.next_number}
                        />
                        <label className="muted-note" htmlFor={`max-${g.company_id}`}>Copies détenues</label>
                        <input
                          id={`max-${g.company_id}`}
                          name="max_copies"
                          type="number"
                          min="1"
                          max="999"
                          defaultValue={g.without_copy}
                        />
                        <label className="muted-note" htmlFor={`exp-${g.company_id}`}>Jusqu'au</label>
                        <input
                          id={`exp-${g.company_id}`}
                          name="expires_on"
                          type="date"
                          defaultValue={g.suggested_expiry ?? ""}
                          required
                        />
                        <button className="compact-button" type="submit">
                          <Save size={14} aria-hidden="true" />
                          Enregistrer
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted-note">
          Le nombre de copies conformes détenues plafonne la flotte exploitable : si tu en as moins que de véhicules en
          service, les véhicules restants ne doivent pas rouler tant que la DREAL n'en a pas délivré d'autres.
        </p>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Copies conformes et échéances véhicules</h2>
            <p>Copie conforme, contrôle technique et assurance — les trois pièces à bord de chaque camion</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Véhicule</th>
                <th>Société</th>
                <th>Copie conforme</th>
                <th>Contrôle technique</th>
                <th>Assurance</th>
                <th>Mettre à jour la copie conforme</th>
              </tr>
            </thead>
            <tbody>
              {data.vehicles.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted-note">Aucun véhicule enregistré.</td>
                </tr>
              ) : (
                data.vehicles.map((v) => (
                  <tr key={v.id}>
                    <td className="strong-cell">
                      {v.plate}
                      <br />
                      <span className="muted-note">
                        {[v.brand, v.model].filter(Boolean).join(" ")} · {v.status}
                      </span>
                    </td>
                    <td>{v.company_name}</td>
                    <td>
                      <Deadline status={v.copy_status} date={v.loti_copy_expires_on} daysLeft={v.days_left} />
                      {v.loti_copy_number ? <><br /><span className="muted-note">N° {v.loti_copy_number}</span></> : null}
                    </td>
                    <td>
                      <Deadline status={v.inspection_status} date={v.next_inspection} daysLeft={null} />
                    </td>
                    <td>
                      <Deadline status={v.insurance_status} date={v.insurance_due_date} daysLeft={null} />
                    </td>
                    <td>
                      <form action={saveVehicleLotiCopy} className="inline-form">
                        <input type="hidden" name="vehicle_id" value={v.id} />
                        <label className="muted-note" htmlFor={`copie-${v.id}`}>N°</label>
                        <input
                          id={`copie-${v.id}`}
                          name="loti_copy_number"
                          defaultValue={v.loti_copy_number ?? ""}
                          placeholder="Copie n°"
                        />
                        <label className="muted-note" htmlFor={`copie-exp-${v.id}`}>Jusqu'au</label>
                        <input
                          id={`copie-exp-${v.id}`}
                          name="loti_copy_expires_on"
                          type="date"
                          defaultValue={v.loti_copy_expires_on ?? ""}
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

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>
              <ShieldAlert size={16} aria-hidden="true" /> Sous-traitants — attestation de vigilance
            </h2>
            <p>
              À réclamer tous les 6 mois. Sans attestation valide, l'URSSAF peut réclamer au donneur d'ordre les
              cotisations impayées du sous-traitant.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Sous-traitant</th>
                <th>Site</th>
                <th>Vigilance URSSAF</th>
                <th>Tournées exposées</th>
                <th>Historique</th>
              </tr>
            </thead>
            <tbody>
              {data.contractors.length === 0 ? (
                <tr>
                  <td colSpan={5} className="muted-note">Aucun sous-traitant enregistré.</td>
                </tr>
              ) : (
                data.contractors.map((c) => (
                  <tr key={c.contractor_id}>
                    <td className="strong-cell">
                      {c.contractor_name}
                      <br />
                      <span className="muted-note">{c.status}</span>
                    </td>
                    <td>{c.site_name}</td>
                    <td>
                      <Deadline status={c.vigilance_status} date={c.vigilance_expires_on} daysLeft={null} />
                    </td>
                    <td className={c.exposed_tournees > 0 ? "margin-negative" : "margin-positive"}>
                      {c.exposed_tournees > 0
                        ? `${formatNumber(c.exposed_tournees)} tournée(s) à venir`
                        : "Aucune exposition"}
                    </td>
                    <td>
                      {c.attestations.length === 0 ? (
                        <span className="muted-note">Aucune pièce</span>
                      ) : (
                        <span className="muted-note">
                          {c.attestations.slice(0, 4).map((a, i) => (
                            <span key={a.id}>
                              {i > 0 ? " · " : ""}
                              {a.kind} → {a.expires_on ?? "?"}
                              {a.download_url ? (
                                <>
                                  {" "}
                                  <a href={a.download_url} target="_blank" rel="noreferrer">
                                    (ouvrir)
                                  </a>
                                </>
                              ) : null}
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="inner-panel">
          <h3>Enregistrer une attestation reçue</h3>
          <form action={saveContractorAttestation} className="form-grid" encType="multipart/form-data">
            <div className="field">
              <label htmlFor="att_contractor">Sous-traitant</label>
              <select id="att_contractor" name="contractor_id" required>
                {data.contractors.length === 0 ? <option value="">Aucun sous-traitant</option> : null}
                {data.contractors.map((c) => (
                  <option key={c.contractor_id} value={c.contractor_id}>{c.contractor_name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="att_kind">Type de pièce</label>
              <select id="att_kind" name="kind" defaultValue="Vigilance URSSAF">
                {ATTESTATION_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="att_ref">Référence</label>
              <input id="att_ref" name="reference" placeholder="N° de l'attestation" />
            </div>
            <div className="field">
              <label htmlFor="att_issued">Délivrée le</label>
              <input id="att_issued" name="issued_on" type="date" required />
            </div>
            <div className="field">
              <label htmlFor="att_expires">Valable jusqu'au</label>
              {/* Obligatoire sauf vigilance URSSAF (6 mois déduits de la délivrance) */}
              <input id="att_expires" name="expires_on" type="date" />
            </div>
            <div className="field">
              <label htmlFor="att_file">Le document (PDF ou photo)</label>
              <input id="att_file" name="file" type="file" accept="application/pdf,image/jpeg,image/png" />
            </div>
            <div className="field">
              <label htmlFor="att_notes">Notes</label>
              <input id="att_notes" name="notes" placeholder="Échéance obligatoire, sauf vigilance URSSAF (6 mois déduits de la délivrance)" />
            </div>
            <div className="full">
              <button className="button" type="submit">
                <FilePlus2 size={16} aria-hidden="true" />
                Enregistrer l'attestation
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Conducteurs — pièces réglementaires</h2>
            <p>
              Permis et visite médicale pour tous ; FIMO/FCO et carte de conducteur exigées seulement pour les sociétés en
              profil « lourd ». Un chauffeur dont une pièce est expirée ne doit pas prendre la route.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Chauffeur</th>
                <th>Site</th>
                <th>État global</th>
                <th>Pièces suivies</th>
              </tr>
            </thead>
            <tbody>
              {data.drivers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="muted-note">
                    Aucune pièce réglementaire enregistrée — dépose-les depuis Social → Dossiers.
                  </td>
                </tr>
              ) : (
                data.drivers.map((d) => (
                  <tr key={d.employee_id}>
                    <td className="strong-cell">{d.employee_name}</td>
                    <td>{d.site_name}</td>
                    <td>
                      <StatusPill value={d.worst} />
                    </td>
                    <td>
                      {d.items.map((i) => (
                        <div key={`${d.employee_id}-${i.category}`}>
                          {categoryLabel(i.category)} — {statusLabel(i.status)}
                          <span className="muted-note"> ({i.expires_on ? formatDate(i.expires_on) : "sans échéance"})</span>
                        </div>
                      ))}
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
