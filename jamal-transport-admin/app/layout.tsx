import type { Metadata } from "next";
import { AppShell, type ShellCompany } from "@/components/app-shell";
import { DoubleSubmitGuard } from "@/components/double-submit-guard";
import { Toaster } from "@/components/toaster";
import { getCurrentUser, type CurrentUser } from "@/lib/session";
import { consumeFlash } from "@/lib/flash";
import { ALL_MODULES } from "@/lib/roles";
import { supa } from "@/lib/db";
import "./globals.css";
import "./styles/dashboard.css";
import "./styles/print.css";
import "./styles/map.css";
import "./styles/vehicle-check.css";

export const metadata: Metadata = {
  title: "Jamal Transport Admin",
  description: "Pilotage administratif, social, comptable et operationnel transport"
};

/**
 * Sociétés à montrer dans la barre latérale :
 *   • gérant de groupe : toutes (sélecteur de vue) — lecture NON filtrée à
 *     dessein, sinon la vue société cacherait les autres choix ;
 *   • gérant de société / chef de site : uniquement la sienne (nom affiché,
 *     pas de sélecteur).
 * Le portail chauffeur n'affiche pas le shell : aucune requête.
 */
async function shellCompanies(user: CurrentUser | null): Promise<ShellCompany[]> {
  if (!user || user.role === "chauffeur" || user.role === "aucun") return [];
  let query = supa().from("companies").select("id, name, color").order("name");
  if (user.role !== "gerant_groupe") {
    if (!user.company_id) return [];
    query = query.eq("id", user.company_id);
  }
  const { data, error } = await query;
  if (error) throw new Error(`Supabase [shell companies]: ${error.message}`);
  return (data ?? []) as ShellCompany[];
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [user, flash] = await Promise.all([getCurrentUser(), consumeFlash()]);
  const companies = await shellCompanies(user);

  return (
    <html lang="fr">
      <body>
        <AppShell
          userName={user?.full_name ?? null}
          roleLabel={user?.role_label ?? null}
          modules={user?.modules ?? ALL_MODULES}
          companies={companies}
          canSwitchCompany={user?.role === "gerant_groupe"}
          viewCompanyId={user?.company_id ?? null}
        >
          {children}
        </AppShell>
        <DoubleSubmitGuard />
        <Toaster flash={flash} />
      </body>
    </html>
  );
}
