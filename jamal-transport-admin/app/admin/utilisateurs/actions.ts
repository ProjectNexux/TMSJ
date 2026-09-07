"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { guard } from "@/lib/action-guard";
import { supa } from "@/lib/db";
import { getWorkspace, normalizeRole, type AppRole } from "@/lib/workspace";
import { modulesFor, MODULE_LABELS, type AppModule } from "@/lib/roles";
import { requireGroupAdmin } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { flashSuccess } from "@/lib/flash";
import { assertNotLastGroupAdmin, countOtherGroupAdmins } from "@/lib/admin-users";

function value(formData: FormData, key: string) {
  const raw = formData.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function siteOrigin(): Promise<string> {
  const h = await headers();
  return (
    process.env.NEXT_PUBLIC_SITE_URL ??
    h.get("origin") ??
    `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"}`
  );
}

/**
 * Traduit le rôle + les choix du formulaire en périmètre cohérent :
 *   gérant de groupe → aucun périmètre ; gérant de société → une société ;
 *   chef de site → un site (et la société de ce site) ; chauffeur → un salarié.
 */
async function resolveScope(role: AppRole, formData: FormData, ws: string) {
  const s = supa();
  let company_id: string | null = null;
  let site_id: string | null = null;

  if (role === "gerant_societe") {
    company_id = value(formData, "company_id");
    if (!company_id) throw new Error("Choisis la société de ce gérant.");
    const { data: company } = await s.from("companies").select("id").eq("id", company_id).maybeSingle();
    if (!company) throw new Error("Société introuvable.");
  }
  if (role === "chef_site") {
    site_id = value(formData, "site_id");
    if (!site_id) throw new Error("Choisis le site de ce chef de site.");
    const { data: site } = await s.from("sites").select("company_id").eq("id", site_id).eq("workspace", ws).maybeSingle();
    if (!site) throw new Error("Site introuvable dans cet espace.");
    company_id = site.company_id;
  }
  return { company_id, site_id };
}

/**
 * Modules cochés dans le formulaire → liste validée (modules connus seulement,
 * « admin » retiré hors gérant de groupe, vide pour un chauffeur).
 */
function resolveModules(role: AppRole, formData: FormData): AppModule[] {
  const picked = formData.getAll("modules").filter((v): v is string => typeof v === "string");
  return modulesFor(role, picked);
}

function describeModules(modules: AppModule[]) {
  return modules.length ? modules.map((m) => MODULE_LABELS[m]).join(", ") : "aucun";
}

/** Invite un utilisateur par email : il reçoit un lien pour choisir son mot de passe. */
export const inviteUser = guard(async function inviteUser(formData: FormData) {
  const admin = await requireGroupAdmin();
  const ws = await getWorkspace();
  const s = supa();

  const email = (value(formData, "email") ?? "").toLowerCase();
  if (!email.includes("@")) throw new Error("Adresse email invalide.");
  const role = normalizeRole(value(formData, "role"));
  if (role === "aucun") throw new Error("Choisis un rôle.");
  const fullName = value(formData, "full_name") ?? email;
  const { company_id, site_id } = await resolveScope(role, formData, ws);
  const modules = resolveModules(role, formData);

  let employeeId: string | null = null;
  if (role === "chauffeur") {
    employeeId = value(formData, "employee_id");
    if (!employeeId) throw new Error("Choisis le salarié correspondant à ce chauffeur.");
    const { data: emp } = await s.from("employees").select("id, auth_user_id").eq("id", employeeId).eq("workspace", ws).maybeSingle();
    if (!emp) throw new Error("Salarié introuvable dans cet espace.");
    if (emp.auth_user_id) throw new Error("Ce salarié a déjà un compte.");
  }

  const { data, error } = await s.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
    redirectTo: `${await siteOrigin()}/auth/callback?next=/auth/reset-password`,
  });
  if (error) throw new Error(`Invitation impossible : ${error.message}`);
  const userId = data.user?.id;
  if (!userId) throw new Error("Invitation envoyée mais compte introuvable.");

  // Rôle et périmètre dans app_metadata : posés par le serveur, hors de portée de l'utilisateur.
  const { error: metaError } = await s.auth.admin.updateUserById(userId, {
    app_metadata: { workspace: ws, app_role: role, company_id, site_id, modules },
  });
  if (metaError) throw new Error(`Rôle non enregistré : ${metaError.message}`);

  if (employeeId) {
    await s.from("employees").update({ auth_user_id: userId }).eq("id", employeeId).eq("workspace", ws);
  }

  await logAudit("invite_user", "auth", userId, `${email} invité comme ${role}${company_id ? ` · société ${company_id}` : ""}${site_id ? ` · site ${site_id}` : ""} · modules : ${describeModules(modules)} · par ${admin.email}`);
  await flashSuccess(`Invitation envoyée à ${email}. Le lien est valable 24 h.`);
  revalidatePath("/admin/utilisateurs");
});

/** Change le rôle et le périmètre d'un compte existant. */
export const updateUserRole = guard(async function updateUserRole(formData: FormData) {
  const admin = await requireGroupAdmin();
  const ws = await getWorkspace();
  const s = supa();
  const userId = value(formData, "user_id") ?? "";
  if (userId === admin.id) throw new Error("Tu ne peux pas modifier ton propre rôle.");

  const { data: target } = await s.auth.admin.getUserById(userId);
  const meta = (target?.user?.app_metadata ?? {}) as { workspace?: string };
  if (!target?.user || meta.workspace !== ws) throw new Error("Compte introuvable dans cet espace.");

  const role = normalizeRole(value(formData, "role"));
  const currentRole = normalizeRole((target.user.app_metadata as { app_role?: string }).app_role);
  // Un compte chauffeur reste un compte chauffeur (lié à un salarié).
  if (currentRole === "chauffeur") {
    throw new Error("Un compte chauffeur ne change pas de rôle : supprime-le et crée un accès back-office.");
  }
  if (role === "chauffeur") {
    throw new Error("Pour faire d'un compte un chauffeur, crée-lui un accès depuis Social → Comptes.");
  }
  const { company_id, site_id } = await resolveScope(role, formData, ws);
  const modules = resolveModules(role, formData);

  // Toutes les validations sont faites AVANT la première écriture. Le
  // dernier gérant du groupe avec le module Admin ne peut pas être rétrogradé
  // (l'auteur ne peut pas se modifier lui-même : vérifié plus haut).
  const wasAdmin = currentRole === "gerant_groupe" && modulesFor(currentRole, (target.user.app_metadata as { modules?: unknown }).modules).includes("admin");
  const staysAdmin = role === "gerant_groupe" && modules.includes("admin");
  if (wasAdmin && !staysAdmin) await assertNotLastGroupAdmin(ws, userId, "retirer ce rôle");

  const { error } = await s.auth.admin.updateUserById(userId, {
    app_metadata: { ...target.user.app_metadata, app_role: role, company_id, site_id, modules },
  });
  if (error) throw new Error(`Mise à jour impossible : ${error.message}`);
  // Deux gérants qui se rétrogradent l'un l'autre au même instant passeraient
  // tous deux la vérification d'avant : on recompte APRÈS et on annule si
  // plus personne n'administre les comptes.
  if (wasAdmin && !staysAdmin && (await countOtherGroupAdmins(ws, "")) === 0) {
    await s.auth.admin.updateUserById(userId, { app_metadata: target.user.app_metadata });
    throw new Error("Annulé : plus aucun gérant du groupe avec le module Admin ne resterait. Le rôle a été rétabli.");
  }

  await logAudit("update_user_role", "auth", userId, `${target.user.email} → ${role}${company_id ? ` · société ${company_id}` : ""}${site_id ? ` · site ${site_id}` : ""} · modules : ${describeModules(modules)}`);
  await flashSuccess("Rôle et modules mis à jour. Ils s'appliquent à la prochaine connexion de l'utilisateur.");
  revalidatePath("/admin/utilisateurs");
});

/** Suspend ou réactive un compte sans le supprimer : il ne peut plus se connecter. */
export const toggleUserActive = guard(async function toggleUserActive(formData: FormData) {
  const admin = await requireGroupAdmin();
  const ws = await getWorkspace();
  const s = supa();
  const userId = value(formData, "user_id") ?? "";
  const activate = value(formData, "activate") === "1";
  if (userId === admin.id) throw new Error("Tu ne peux pas suspendre ton propre compte.");

  const { data: target } = await s.auth.admin.getUserById(userId);
  if (!target?.user || (target.user.app_metadata as { workspace?: string })?.workspace !== ws) {
    throw new Error("Compte introuvable dans cet espace.");
  }
  if (!activate) await assertNotLastGroupAdmin(ws, userId, "suspendre ce compte");

  // Suspension = bannissement (100 ans) ; réactivation = "none".
  const { error } = await s.auth.admin.updateUserById(userId, { ban_duration: activate ? "none" : "876000h" });
  if (error) throw new Error(`Opération impossible : ${error.message}`);

  await logAudit(activate ? "activate_user" : "suspend_user", "auth", userId, target.user.email ?? userId);
  await flashSuccess(activate ? "Compte réactivé." : "Compte suspendu : il ne peut plus se connecter.");
  revalidatePath("/admin/utilisateurs");
});

/** Renvoie une invitation / un lien de mot de passe. */
export const resendInvite = guard(async function resendInvite(formData: FormData) {
  await requireGroupAdmin();
  const ws = await getWorkspace();
  const s = supa();
  const userId = value(formData, "user_id") ?? "";
  const { data: target } = await s.auth.admin.getUserById(userId);
  const email = target?.user?.email;
  if (!target?.user || !email || (target.user.app_metadata as { workspace?: string })?.workspace !== ws) {
    throw new Error("Compte introuvable dans cet espace.");
  }
  const { error } = await s.auth.resetPasswordForEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback?next=/auth/reset-password`,
  });
  if (error) throw new Error(`Envoi impossible : ${error.message}`);
  await logAudit("resend_invite", "auth", userId, email);
  await flashSuccess(`Lien envoyé à ${email}.`);
  revalidatePath("/admin/utilisateurs");
});

/** Suppression définitive d'un compte (le salarié éventuel reste). */
export const deleteUser = guard(async function deleteUser(formData: FormData) {
  const admin = await requireGroupAdmin();
  const ws = await getWorkspace();
  const s = supa();
  const userId = value(formData, "user_id") ?? "";
  if (userId === admin.id) throw new Error("Tu ne peux pas supprimer ton propre compte.");
  if (value(formData, "confirm") !== "SUPPRIMER") throw new Error("Tape SUPPRIMER pour confirmer.");

  const { data: target } = await s.auth.admin.getUserById(userId);
  if (!target?.user || (target.user.app_metadata as { workspace?: string })?.workspace !== ws) {
    throw new Error("Compte introuvable dans cet espace.");
  }
  await assertNotLastGroupAdmin(ws, userId, "supprimer ce compte");
  await s.from("employees").update({ auth_user_id: null }).eq("auth_user_id", userId).eq("workspace", ws);
  const { error } = await s.auth.admin.deleteUser(userId);
  if (error) throw new Error(`Suppression impossible : ${error.message}`);

  await logAudit("delete_user", "auth", userId, target.user.email ?? userId);
  await flashSuccess("Compte supprimé.");
  revalidatePath("/admin/utilisateurs");
});
