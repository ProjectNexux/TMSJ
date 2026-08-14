/**
 * lib/employee-docs.ts — dossier numérique du salarié.
 * Fichiers stockés dans le bucket PRIVÉ `employee-docs` (contrairement à Pikka
 * qui les exposait en public) ; téléchargement uniquement via URL signée 1 h.
 */

import { supa, unwrap } from "@/lib/db";
import { getWorkspace } from "@/lib/workspace";

/** Catégories orientées transport (permis, FIMO, carte conducteur…). */
export const EMPLOYEE_DOC_CATEGORIES = [
  "Permis B",
  "Permis C",
  "Permis CE",
  "FIMO / FCO",
  "Carte conducteur",
  "CNI / Passeport",
  "Titre de sejour",
  "Carte vitale",
  "Mutuelle",
  "RIB",
  "Justificatif de domicile",
  "Contrat de travail",
  "Avenant",
  "Visite medicale",
  "Attestation formation",
  "Photo",
  "Autre",
];

export type EmployeeDocRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  site_name: string;
  category: string;
  file_path: string;
  file_name: string;
  expires_on: string | null;
  notes: string | null;
  uploaded_at: string;
  /** Valide | Expire bientot | Expire */
  expiry_status: string;
  download_url: string | null;
};

export async function getEmployeeDocuments(): Promise<EmployeeDocRow[]> {
  const ws = await getWorkspace();
  const s = supa();
  const rows = unwrap<any[]>(
    await s
      .from("employee_documents")
      .select("*, employees(first_name, last_name, sites(name))")
      .eq("workspace", ws)
      .order("uploaded_at", { ascending: false }),
    "employee documents"
  );

  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const result: EmployeeDocRow[] = [];
  for (const row of rows) {
    const { employees: emp, ...doc } = row;
    let expiryStatus = "Valide";
    if (doc.expires_on) {
      if (doc.expires_on < today) expiryStatus = "Expire";
      else if (doc.expires_on <= soon) expiryStatus = "Expire bientot";
    }

    // URL signée 1 h — jamais d'URL publique
    const { data: signed } = await s.storage.from("employee-docs").createSignedUrl(doc.file_path, 3600);

    result.push({
      ...doc,
      employee_name: emp ? `${emp.first_name} ${emp.last_name}` : "",
      site_name: emp?.sites?.name ?? "",
      expiry_status: expiryStatus,
      download_url: signed?.signedUrl ?? null,
    });
  }

  return result;
}

export type DocAlertSummary = {
  total: number;
  expiring: number;
  expired: number;
};

export function docAlerts(docs: EmployeeDocRow[]): DocAlertSummary {
  return {
    total: docs.length,
    expiring: docs.filter((d) => d.expiry_status === "Expire bientot").length,
    expired: docs.filter((d) => d.expiry_status === "Expire").length,
  };
}
