"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Truck } from "lucide-react";
import { login } from "./actions";

export default function LoginPage() {
  const [state, formAction, pending] = useActionState(login, undefined);

  return (
    <main className="login-screen">
      <form action={formAction} className="login-card">
        <div className="login-brand">
          <span className="login-logo">
            <Truck size={22} aria-hidden="true" />
          </span>
          <div>
            <h1>Jamal Transport</h1>
            <p>Exploitation et chauffeurs</p>
          </div>
        </div>

        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" required autoFocus />
        </div>

        <div className="field">
          <label htmlFor="password">Mot de passe</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>

        {state?.error ? <p className="login-error">{state.error}</p> : null}

        <button className="button login-submit" type="submit" disabled={pending}>
          {pending ? "Connexion..." : "Se connecter"}
        </button>

        <p className="login-hint">
          Chauffeurs : vos identifiants vous ouvrent directement vos tournées du jour.
        </p>
        <p className="login-hint">
          <Link href="/login/mot-de-passe-oublie">Mot de passe oublié ?</Link>
        </p>
      </form>
    </main>
  );
}
