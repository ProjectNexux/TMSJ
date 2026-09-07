import { financePageGuard } from "@/lib/session";
import Link from "next/link";
import { ArrowLeft, Save } from "lucide-react";
import { saveInvoiceSettings } from "@/app/facturation/actions";
import { PageHeader } from "@/components/page-header";
import { getCompanyOptions } from "@/lib/queries";
import { getScope } from "@/lib/workspace";
import { getInvoiceSettings } from "@/lib/invoices";
import { PendingButton } from "@/app/facturation/pending-button";

export const dynamic = "force-dynamic";

export default async function InvoiceSettingsPage() {
  await financePageGuard();
  const [allCompanies, settings, scope] = await Promise.all([getCompanyOptions(), getInvoiceSettings(), getScope()]);
  // Un gérant de société ne voit (et ne modifie) que les paramètres de la sienne.
  const companies = allCompanies.filter((c) => !scope.company_id || c.id === scope.company_id);

  return (
    <main className="page">
      <PageHeader eyebrow="Finance" title="Paramètres de facturation" />
      <p>
        <Link href="/facturation" className="button secondary">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour aux factures
        </Link>
      </p>

      <section className="grid-2">
        {companies.map((company) => {
          const s = settings.find((x) => x.company_id === company.id);
          return (
            <div className="panel" key={company.id}>
              <div className="panel-header">
                <div>
                  <h2>{company.label}</h2>
                  <p>Mentions figées dans chaque facture émise par cette société</p>
                </div>
              </div>
              <form action={saveInvoiceSettings} className="form-grid">
                <input type="hidden" name="company_id" value={company.id} />
                <div className="field">
                  <label htmlFor={`legal_${company.id}`}>Raison sociale</label>
                  <input id={`legal_${company.id}`} name="legal_name" defaultValue={s?.legal_name ?? company.label} required />
                </div>
                <div className="field">
                  <label htmlFor={`form_${company.id}`}>Forme juridique</label>
                  <input id={`form_${company.id}`} name="legal_form" defaultValue={s?.legal_form ?? ""} placeholder="SAS, SARL, EURL…" />
                </div>
                <div className="field">
                  <label htmlFor={`cap_${company.id}`}>Capital social</label>
                  <input id={`cap_${company.id}`} name="capital" defaultValue={s?.capital ?? ""} placeholder="10 000 €" />
                </div>
                <div className="field">
                  <label htmlFor={`rcs_${company.id}`}>RCS</label>
                  <input id={`rcs_${company.id}`} name="rcs" defaultValue={s?.rcs ?? ""} placeholder="Nanterre 891 234 567" />
                </div>
                <div className="field">
                  <label htmlFor={`addr_${company.id}`}>Adresse</label>
                  <input id={`addr_${company.id}`} name="address" defaultValue={s?.address ?? ""} />
                </div>
                <div className="field">
                  <label htmlFor={`siret_${company.id}`}>SIRET</label>
                  <input id={`siret_${company.id}`} name="siret" defaultValue={s?.siret ?? ""} />
                </div>
                <div className="field">
                  <label htmlFor={`vat_${company.id}`}>N° TVA</label>
                  <input id={`vat_${company.id}`} name="vat_number" defaultValue={s?.vat_number ?? ""} />
                </div>
                <div className="field">
                  <label htmlFor={`iban_${company.id}`}>IBAN</label>
                  <input id={`iban_${company.id}`} name="iban" defaultValue={s?.iban ?? ""} />
                </div>
                <div className="field">
                  <label htmlFor={`prefix_${company.id}`}>Préfixe factures</label>
                  {/* 1 à 6 majuscules/chiffres, unique par espace : c'est la série de numéros de la société. */}
                  <input id={`prefix_${company.id}`} name="prefix" defaultValue={s?.prefix ?? "FAC"} maxLength={6} pattern="[A-Z0-9]{1,6}" title="1 à 6 lettres majuscules ou chiffres" required />
                </div>
                <div className="field">
                  <label htmlFor={`tva_${company.id}`}>TVA (%)</label>
                  <select id={`tva_${company.id}`} name="tva_rate" defaultValue={String(s?.tva_rate ?? 20)}>
                    <option value="20">20</option>
                    <option value="10">10</option>
                    <option value="5.5">5,5</option>
                    <option value="0">0 (non applicable)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`regime_${company.id}`}>Régime de TVA</label>
                  <select id={`regime_${company.id}`} name="vat_regime" defaultValue={s?.vat_regime ?? "encaissements"}>
                    <option value="encaissements">TVA sur les encaissements (prestations de services)</option>
                    <option value="debits">TVA sur les débits (option)</option>
                  </select>
                </div>
                <div className="full">
                  <PendingButton pendingLabel="Enregistrement…">
                    <Save size={16} aria-hidden="true" />
                    Enregistrer
                  </PendingButton>
                </div>
              </form>
            </div>
          );
        })}
      </section>
    </main>
  );
}
