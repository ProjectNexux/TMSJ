import { financePageGuard } from "@/lib/session";
import { Save } from "lucide-react";
import { savePricingProfile } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { formatCurrency } from "@/lib/format";
import { getCompanyOptions } from "@/lib/queries";
import { computeMissionPrice, getPricingProfiles } from "@/lib/pricing";

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  await financePageGuard();
  const companies = await getCompanyOptions();
  const profiles = await getPricingProfiles();

  return (
    <main className="page">
      <PageHeader eyebrow="Commercial" title="Grille tarifaire" />
      <p className="muted-note">
        Quand une mission est créée sans prix, l'app le calcule automatiquement avec la grille de la société :
        frais fixes + km × tarif, majoration ADR, surcharge gazole indexée, multiplicateur d'urgence.
      </p>

      <section className="grid-2">
        {companies.map((company) => {
          const p = profiles.find((x) => x.company_id === company.id);
          const example = p
            ? computeMissionPrice(p, 100, false, "Normale")
            : null;
          return (
            <div className="panel" key={company.id}>
              <div className="panel-header">
                <div>
                  <h2>{company.label}</h2>
                  <p>
                    {example
                      ? `Exemple : mission de 100 km = ${formatCurrency(example.total)} HT`
                      : "Aucune grille — la première sauvegarde la crée"}
                  </p>
                </div>
              </div>
              <form action={savePricingProfile} className="form-grid">
                <input type="hidden" name="company_id" value={company.id} />
                <div className="field">
                  <label htmlFor={`base_${company.id}`}>Frais fixes / mission (€)</label>
                  <input id={`base_${company.id}`} name="base_fee" type="number" step="0.01" min="0" defaultValue={p?.base_fee ?? 50} />
                </div>
                <div className="field">
                  <label htmlFor={`km_${company.id}`}>Tarif au km (€/km)</label>
                  <input id={`km_${company.id}`} name="per_km" type="number" step="0.01" min="0" defaultValue={p?.per_km ?? 1.1} />
                </div>
                <div className="field">
                  <label htmlFor={`adr_${company.id}`}>Majoration ADR (%)</label>
                  <input id={`adr_${company.id}`} name="adr_surcharge_pct" type="number" step="0.1" min="0" defaultValue={p?.adr_surcharge_pct ?? 15} />
                </div>
                <div className="field">
                  <label htmlFor={`urg_${company.id}`}>Multiplicateur urgence</label>
                  <input id={`urg_${company.id}`} name="urgent_multiplier" type="number" step="0.05" min="1" defaultValue={p?.urgent_multiplier ?? 1.25} />
                </div>
                <div className="field">
                  <label htmlFor={`fref_${company.id}`}>Gazole de référence (€/L)</label>
                  <input id={`fref_${company.id}`} name="fuel_reference_price" type="number" step="0.01" min="0" defaultValue={p?.fuel_reference_price ?? 1.6} />
                </div>
                <div className="field">
                  <label htmlFor={`fcur_${company.id}`}>Gazole actuel (€/L)</label>
                  <input id={`fcur_${company.id}`} name="fuel_current_price" type="number" step="0.01" min="0" defaultValue={p?.fuel_current_price ?? 1.6} />
                </div>
                <div className="field">
                  <label htmlFor={`fstep_${company.id}`}>Surcharge par 0,10 € (%)</label>
                  <input id={`fstep_${company.id}`} name="fuel_step_pct" type="number" step="0.1" min="0" defaultValue={p?.fuel_step_pct ?? 0.5} />
                </div>
                <div className="full">
                  <button className="button" type="submit"><Save size={16} aria-hidden="true" />Enregistrer la grille</button>
                </div>
              </form>
            </div>
          );
        })}
      </section>
    </main>
  );
}
