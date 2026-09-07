/**
 * lib/employee-docs.ts — dossier numérique du salarié.
 * Fichiers stockés dans le bucket PRIVÉ `employee-docs` (contrairement à Pikka
 * qui les exposait en public) ; téléchargement uniquement via URL signée 1 h.
 */

import { MAX_ROWS, unwrap } from "@/lib/db";
import { scopedSupa } from "@/lib/scope";
import { getScope, getWorkspace } from "@/lib/workspace";
import { todayParis } from "@/lib/format";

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
  const s = (await scopedSupa());
  const scope = await getScope();
  // `employee_documents` n'est rattachée que par salarié : sans ce filtre, un
  // chef de site verrait les dossiers de tout le groupe. Le périmètre passe
  // par la jointure embarquée `employees!inner` (pas de liste d'ids en `.in()`).
  let query = s
    .from("employee_documents")
    .select("*, employees!inner(first_name, last_name, company_id, site_id, sites(name))")
    .eq("workspace", ws)
    .order("uploaded_at", { ascending: false })
    .limit(MAX_ROWS - 1);
  if (scope.role === "chef_site" && scope.site_id) query = query.eq("employees.site_id", scope.site_id);
  else if ((scope.role === "chef_site" || scope.role === "gerant_societe") && scope.company_id) {
    query = query.eq("employees.company_id", scope.company_id);
  }
  const rows = unwrap<any[]>(await query, "employee documents");

  // URLs signées 1 h, générées EN UNE FOIS pour tout le dossier (plus de N+1).
  const paths = rows.map((r) => r.file_path).filter((p): p is string => Boolean(p));
  const signedByPath = new Map<string, string>();
  if (paths.length > 0) {
    const { data: signed, error } = await s.storage.from("employee-docs").createSignedUrls(paths, 3600);
    if (error) throw new Error(`Supabase [employee-docs signed urls]: ${error.message}`);
    for (const item of signed ?? []) {
      if (item.path && item.signedUrl && !item.error) signedByPath.set(item.path, item.signedUrl);
    }
  }

  const today = todayParis();
  const soonDate = new Date(`${today}T00:00:00Z`);
  soonDate.setUTCDate(soonDate.getUTCDate() + 30);
  const soon = soonDate.toISOString().slice(0, 10);

  const result: EmployeeDocRow[] = [];
  for (const row of rows) {
    const { employees: emp, ...doc } = row;
    let expiryStatus = "Valide";
    if (doc.expires_on) {
      if (doc.expires_on < today) expiryStatus = "Expire";
      else if (doc.expires_on <= soon) expiryStatus = "Expire bientot";
    }

    // Jamais d'URL publique : lien signé 1 h ou rien.
    result.push({
      ...doc,
      employee_name: emp ? `${emp.first_name} ${emp.last_name}` : "",
      site_name: emp?.sites?.name ?? "",
      expiry_status: expiryStatus,
      download_url: signedByPath.get(doc.file_path) ?? null,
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
