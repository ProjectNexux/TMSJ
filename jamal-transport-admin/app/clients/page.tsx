import { Plus } from "lucide-react";
import { createClient } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getCompanyOptions } from "@/lib/queries";
import { getClients } from "@/lib/missions";

export const dynamic = "force-dynamic";

export default async function ClientsPage() {
  const clients = await getClients();
  const companies = await getCompanyOptions();
  const revenue = clients.reduce((sum, c) => sum + c.revenue, 0);
  const missions = clients.reduce((sum, c) => sum + c.missions_count, 0);

  return (
    <main className="page">
      <PageHeader eyebrow="Commercial" title="Clients" />

      <section className="stat-grid">
        <article className="stat-card"><span>Clients</span><strong>{formatNumber(clients.length)}</strong></article>
        <article className="stat-card"><span>Missions liées</span><strong>{formatNumber(missions)}</strong></article>
        <article className="stat-card"><span>CA missions</span><strong>{formatCurrency(revenue)}</strong></article>
        <article className="stat-card"><span>Sociétés couvertes</span><strong>{formatNumber(companies.length)}</strong></article>
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter un client</h2>
              <p>Référentiel unique — réutilisé par les missions et la facturation</p>
            </div>
          </div>
          <form action={createClient} className="form-grid">
            <div className="field">
              <label htmlFor="name">Raison sociale</label>
              <input id="name" name="name" required />
            </div>
            <div className="field">
              <label htmlFor="company_id">Société (interne)</label>
              <select id="company_id" name="company_id" required>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="contact_name">Contact</label>
              <input id="contact_name" name="contact_name" />
            </div>
            <div className="field">
              <label htmlFor="siret">SIRET</label>
              <input id="siret" name="siret" inputMode="numeric" maxLength={14} />
            </div>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" />
            </div>
            <div className="field">
              <label htmlFor="phone">Téléphone</label>
              <input id="phone" name="phone" />
            </div>
            <div className="field">
              <label htmlFor="address">Adresse</label>
              <input id="address" name="address" />
            </div>
            <div className="field">
              <label htmlFor="postal_code">Code postal</label>
              <input id="postal_code" name="postal_code" />
            </div>
            <div className="field">
              <label htmlFor="city">Ville</label>
              <input id="city" name="city" />
            </div>
            <div className="full">
              <button className="button" type="submit">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </button>
            </div>
          </form>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Portefeuille clients</h2>
              <p>Missions et chiffre d'affaires par client</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Contact</th>
                  <th>Ville</th>
                  <th>Société</th>
                  <th>Missions</th>
                  <th>CA</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => (
                  <tr key={client.id}>
                    <td className="strong-cell">
                      {client.name}
                      {client.siret ? <div className="muted-note">SIRET {client.siret}</div> : null}
                    </td>
                    <td>
                      {client.contact_name ?? "—"}
                      {client.phone ? <div className="muted-note">{client.phone}</div> : null}
                    </td>
                    <td>{client.city ?? "—"}</td>
                    <td>{client.company_name}</td>
                    <td>{formatNumber(client.missions_count)}</td>
                    <td>{formatCurrency(client.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </main>
  );
}
