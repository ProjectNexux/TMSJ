"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";

/**
 * Bouton « Remplir depuis le SIRET » du formulaire client.
 * Lit le numéro tapé dans le champ SIRET, interroge /api/entreprise et
 * remplit raison sociale, adresse, code postal et ville du formulaire.
 * Les champs restent modifiables après remplissage.
 */
export function SiretAutofill() {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function fill() {
    const get = (id: string) => document.getElementById(id) as HTMLInputElement | null;
    const siret = get("siret")?.value ?? "";

    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/entreprise?siret=${encodeURIComponent(siret)}`);
      const data = await res.json();
      if (!res.ok) {
        setMessage({ text: data.error ?? "Recherche impossible.", error: true });
        return;
      }

      const setVal = (id: string, v: string) => {
        const el = get(id);
        if (el && v) el.value = v;
      };
      setVal("name", data.name);
      setVal("address", data.address);
      setVal("postal_code", data.postal_code);
      setVal("city", data.city);
      if (data.siret) setVal("siret", data.siret);

      setMessage({ text: `Trouvé : ${data.name}`, error: false });
    } catch {
      setMessage({ text: "Recherche impossible — vérifie la connexion.", error: true });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="siret-autofill">
      <button type="button" className="compact-button" onClick={fill} disabled={loading}>
        <Sparkles size={13} aria-hidden="true" />
        {loading ? "Recherche…" : "Remplir depuis le SIRET"}
      </button>
      {message ? (
        <span className={message.error ? "field-error" : "muted-note"}>{message.text}</span>
      ) : null}
    </div>
  );
}
