import { DeleteButton } from "@/components/delete-button";
import { Plus } from "lucide-react";
import { createTask, deleteTask, updateTaskStatus } from "@/app/actions";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { StatusPill } from "@/components/status-pill";
import { EmptyState } from "@/components/empty-state";
import { PendingButton } from "@/components/pending-button";
import { formatDate, formatNumber } from "@/lib/format";
import { getSiteOptions, getTasks } from "@/lib/queries";
import { modulePageGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SteeringPage() {
  // Écran du module Exploitation : refusé si le module n'est pas activé.
  await modulePageGuard("exploitation");
  const [tasks, sites] = await Promise.all([getTasks(), getSiteOptions()]);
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
        <StatCard label="Terminées" value={formatNumber(done)} tone="green" />
      </section>

      <section className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Ajouter une tache</h2>
              <p>Domaine, responsable et échéance</p>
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
                <option value="Comptabilite">Comptabilité</option>
                <option>Social</option>
                <option value="Operations">Opérations</option>
                <option>Sous-traitance</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="priority">Priorité</label>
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
              <label htmlFor="due_date">Échéance</label>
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
              <PendingButton pendingLabel="Ajout…">
                <Plus size={16} aria-hidden="true" />
                Ajouter
              </PendingButton>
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
          {tasks.length === 0 ? (
            <EmptyState
              title="Aucune tâche pour le moment"
              hint="Crée la première tâche avec le formulaire ci-contre : domaine, responsable et échéance."
            />
          ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tache</th>
                  <th>Domaine</th>
                  <th>Responsable</th>
                  <th>Échéance</th>
                  <th>Priorité</th>
                  <th>État</th>
                  <th>MAJ</th>
                  <th aria-label="Actions"></th>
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
                        <PendingButton className="compact-button" pendingLabel="…">
                          OK
                        </PendingButton>
                      </form>
                    </td>
                    <td className="num">
                      <DeleteButton action={deleteTask} id={task.id} quoi={`la tâche « ${task.title} »`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      </section>
    </main>
  );
}
