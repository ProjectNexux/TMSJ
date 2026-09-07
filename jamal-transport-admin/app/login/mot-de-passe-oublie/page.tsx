"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { MailQuestion } from "lucide-react";
import { requestPasswordReset, type ForgotState } from "./actions";

export default function ForgotPasswordPage() {
  const [state, formAction, pending] = useActionState<ForgotState, FormData>(requestPasswordReset, undefined);
  const params = useSearchParams();
  const expired = params.get("error") === "lien_expire";

  return (
    <main className="login-screen">
      <form action={formAction} className="login-card">
        <div className="login-brand">
          <span className="login-logo">
            <MailQuestion size={22} aria-hidden="true" />
          </span>
          <div>
            <h1>Mot de passe oublié</h1>
            <p>On t&apos;envoie un lien pour en choisir un nouveau</p>
          </div>
        </div>

        {expired ? <p className="login-error">Le lien précédent a expiré — demande-en un nouveau.</p> : null}

        {state?.done ? (
          <>
            <p className="login-hint">
              Si cette adresse a un compte, un email vient de partir. Ouvre le lien qu&apos;il contient — il est
              valable une heure.
            </p>
            <Link className="button login-submit" href="/login">
              Retour à la connexion
            </Link>
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="email">Ton email de connexion</label>
              <input id="email" name="email" type="email" autoComplete="email" required autoFocus />
            </div>
            {state?.error ? <p className="login-error">{state.error}</p> : null}
            <button className="button login-submit" type="submit" disabled={pending}>
              {pending ? "Envoi…" : "M'envoyer le lien"}
            </button>
            <p className="login-hint">
              <Link href="/login">Retour à la connexion</Link>
            </p>
          </>
        )}
      </form>
    </main>
  );
}
