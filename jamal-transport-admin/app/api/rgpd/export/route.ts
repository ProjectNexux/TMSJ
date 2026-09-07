import { NextResponse } from "next/server";
import { supa } from "@/lib/db";
import { getScope, getWorkspace } from "@/lib/workspace";
import { findInScope } from "@/lib/scope";
import { todayParis } from "@/lib/format";
import { requireBackOffice } from "@/lib/session";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * Export des données personnelles d'un salarié (droit d'accès / portabilité,
 * RGPD art. 15 et 20). Un fichier JSON lisible, à remettre au salarié qui le
 * demande. Les fichiers (permis, contrat…) ne sont pas inclus : seuls leurs
 * intitulés et dates — les documents eux-mêmes se remettent à part.
 */
export async function GET(request: Request) {
  try {
    await requireBackOffice();
  } catch {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  const ws = await getWorkspace();
  const employeeId = new URL(request.url).searchParams.get("employee_id") ?? "";
  if (!employeeId) return NextResponse.json({ error: "employee_id manquant" }, { status: 400 });

  // Le salarié doit être dans le périmètre (société / site) de l'utilisateur.
  const scope = await getScope();
  const inScope = await findInScope("employees", employeeId, ws, scope);
  if (!inScope) return NextResponse.json({ error: "Accès refusé : salarié hors de ton périmètre" }, { status: 403 });

  const s = supa();
  const { data: employee } = await s
    .from("employees")
    .select("id, first_name, last_name, role, contract_type, status, hire_date, email, phone, site_id, company_id, monthly_gross_salary, contract_hours, meal_allowance_daily")
    .eq("id", employeeId)
    .eq("workspace", ws)
    .maybeSingle();
  if (!employee) return NextResponse.json({ error: "Salarié introuvable dans cet espace" }, { status: 404 });

  // Chaque requête est filtrée sur CE salarié : l'export ne doit jamais
  // embarquer les données d'un collègue.
  const [docs, tournees, payroll, positions, absences] = await Promise.all([
    s.from("employee_documents").select("category, file_name, expires_on, notes, uploaded_at").eq("workspace", ws).eq("employee_id", employeeId),
    s.from("tournees").select("reference, name, scheduled_date, status, km_estimated, hours_estimated").eq("workspace", ws).eq("driver_id", employeeId).order("scheduled_date", { ascending: false }).limit(2000),
    s.from("payroll_variables").select("period, worked_days, overtime_hours, bonus_amount, deductions, km_allowance, unpaid_absence_hours, status").eq("workspace", ws).eq("employee_id", employeeId).order("period", { ascending: false }),
    s.from("driver_positions").select("lat, lng, speed_kmh, recorded_at").eq("workspace", ws).eq("employee_id", employeeId).order("recorded_at", { ascending: false }).limit(5000),
    s.from("absences").select("start_date, end_date, type, notes").eq("workspace", ws).eq("employee_id", employeeId),
  ]);

  const payload = {
    exported_at: new Date().toISOString(),
    notice:
      "Export des données personnelles détenues par l'employeur au titre du RGPD. " +
      "Les données de paie et de facturation sont conservées 10 ans (Code de commerce, art. L123-22) " +
      "et ne peuvent pas être effacées à la demande ; les positions GPS sont conservées 90 jours au plus, " +
      "les journaux d'audit 3 ans.",
    salarie: employee,
    documents: docs.data ?? [],
    tournees: tournees.data ?? [],
    variables_de_paie: payroll.data ?? [],
    absences: absences.data ?? [],
    positions_gps: positions.data ?? [],
  };

  await logAudit("rgpd_export", "employees", employeeId, `Export RGPD de ${employee.first_name} ${employee.last_name}`);

  const fileName = `rgpd-${employee.last_name}-${employee.first_name}-${todayParis()}.json`
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-");

  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
