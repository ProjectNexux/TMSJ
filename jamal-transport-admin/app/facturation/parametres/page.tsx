import Link from "next/link";
import { ArrowLeft, Save } from "lucide-react";
import { saveInvoiceSettings } from "@/app/facturation/actions";
import { PageHeader } from "@/components/page-header";
import { getCompanyOptions } from "@/lib/queries";
import { getInvoiceSettings } from "@/lib/invoices";

export const dynamic = "force-dynamic";

export default async function InvoiceSettingsPage() {
  const companies = await getCompanyOptions();
  const settings = await getInvoiceSettings();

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
                  <input id={`prefix_${company.id}`} name="prefix" defaultValue={s?.prefix ?? "FAC"} maxLength={6} />
                </div>
                <div className="field">
                  <label htmlFor={`tva_${company.id}`}>TVA (%)</label>
                  <input id={`tva_${company.id}`} name="tva_rate" type="number" step="0.1" defaultValue={s?.tva_rate ?? 20} />
                </div>
                <div className="full">
                  <button className="button" type="submit">
                    <Save size={16} aria-hidden="true" />
                    Enregistrer
                  </button>
                </div>
              </form>
            </div>
          );
        })}
      </section>
    </main>
  );
}
