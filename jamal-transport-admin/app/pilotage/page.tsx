import { Plus } from "lucide-react";
import { createTask, updateTaskStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { formatDate, formatNumber } from "@/lib/format";
import { getSiteOptions, getTasks } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SteeringPage() {
  const tasks = await getTasks();
  const sites = await getSiteOptions();
  const open = tasks.filter((task) => task.status !== "Termine").length;
  const critical = tasks.filter((task) => task.priority === "Critique").length;
  const blocked = tasks.filter((task) => task.status === "Bloque").length;
  const done = tasks.filter((task) => task.status === "Termine").length;

  return (
    <main className="page">
      <PageHeader eyebrow="Pilotage" title="Taches et priorites" />

      <section className="stat-grid">
        <StatCard label="Ouvertes" value={formatNumber(open)} tone="blue" />
        <StatCard label="Critiques" value={formatNumber(critical)} tone="red" />
        <StatCard label="Bloquees" value={formatNumber(blocked)} tone="orange" />
        <StatCard label="Terminees" value={formatNumber(done)} tone="green" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter une tache</h2>
              <p>Domaine, responsable et echeance</p>
            </div>
          </div>
          <form action={createTask} className="form-grid">
            <div className="field full">
              <label htmlFor="title">Tache</label>
              <input id="title" name="title" required />
            </div>
            <div className="field">
              <label htmlFor="domain">Domaine</label>
              <select id="domain" name="domain" defaultValue="Operations">
                <option>Administratif</option>
                <option>Comptabilite</option>
                <option>Social</option>
                <option>Operations</option>
                <option>Sous-traitance</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="priority">Priorite</label>
              <select id="priority" name="priority" defaultValue="Moyenne">
                <option>Basse</option>
                <option>Moyenne</option>
                <option>Haute</option>
                <option>Critique</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="owner">Responsable</label>
              <input id="owner" name="owner" required />
            </div>
            <div className="field">
              <label htmlFor="due_date">Echeance</label>
              <input id="due_date" name="due_date" type="date" />
            </div>
            <div className="field full">
              <label htmlFor="site_id">Site</label>
              <select id="site_id" name="site_id" defaultValue="">
                <option value="">Tous sites</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field full">
              <label htmlFor="notes">Note</label>
              <textarea id="notes" name="notes" />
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
              <h2>Suivi</h2>
              <p>Avancement par responsable</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tache</th>
                  <th>Domaine</th>
                  <th>Responsable</th>
                  <th>Echeance</th>
                  <th>Priorite</th>
                  <th>Etat</th>
                  <th>MAJ</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td className="strong-cell">{task.title}</td>
                    <td>{task.domain}</td>
                    <td>{task.owner}</td>
                    <td>{formatDate(task.due_date)}</td>
                    <td>
                      <StatusPill value={task.priority} />
                    </td>
                    <td>
                      <StatusPill value={task.status} />
                    </td>
                    <td>
                      <form action={updateTaskStatus} className="inline-form">
                        <input type="hidden" name="id" value={task.id} />
                        <select name="status" defaultValue={task.status} aria-label={`Etat ${task.title}`}>
                          <option>A faire</option>
                          <option>En cours</option>
                          <option>Bloque</option>
                          <option>Termine</option>
                        </select>
                        <button className="compact-button" type="submit">
                          OK
                        </button>
                      </form>
                    </td>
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
