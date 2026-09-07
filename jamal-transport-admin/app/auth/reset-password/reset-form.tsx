"use client";

import { useActionState } from "react";
import { updatePassword, type ResetState } from "./actions";

export function ResetForm() {
  const [state, formAction, pending] = useActionState<ResetState, FormData>(updatePassword, undefined);

  return (
    <form action={formAction}>
      <div className="field">
        <label htmlFor="password">Nouveau mot de passe</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
      </div>
      <div className="field">
        <label htmlFor="confirm">Confirme-le</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
      </div>
      {state?.error ? <p className="login-error">{state.error}</p> : null}
      <button className="button login-submit" type="submit" disabled={pending}>
        {pending ? "Enregistrement…" : "Enregistrer et me connecter"}
      </button>
      <p className="login-hint">8 caractères minimum. Tu seras connecté directement après.</p>
    </form>
  );
}
