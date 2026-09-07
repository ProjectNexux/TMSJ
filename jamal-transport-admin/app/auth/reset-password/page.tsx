import { KeyRound } from "lucide-react";
import { createSupabaseServerClient } from "@/lib/supabase-auth";
import { ResetForm } from "./reset-form";

export const dynamic = "force-dynamic";

/**
 * Définition du mot de passe. On arrive ici APRÈS /auth/callback, qui a
 * déjà transformé le lien reçu par email en session. Sans session valide,
 * on propose de redemander un lien plutôt que d'afficher un formulaire qui
 * échouerait.
 */
export default async function ResetPasswordPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <span className="login-logo">
            <KeyRound size={22} aria-hidden="true" />
          </span>
          <div>
            <h1>Nouveau mot de passe</h1>
            <p>{user?.email ?? "Jamal Transport"}</p>
          </div>
        </div>

        {!user ? (
          <>
            <p className="login-error">Ce lien a expiré ou a déjà été utilisé.</p>
            <a className="button login-submit" href="/login/mot-de-passe-oublie">
              Redemander un lien
            </a>
          </>
        ) : (
          <ResetForm />
        )}
      </div>
    </main>
  );
}
