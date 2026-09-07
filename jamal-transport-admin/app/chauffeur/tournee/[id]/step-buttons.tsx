"use client";

import { useState, useTransition } from "react";
import { updateDeliveryStep } from "@/app/chauffeur/actions";

const STEPS = [
  { key: "enleve", label: "Enlevé" },
  { key: "en_transit", label: "En transit" },
  { key: "en_livraison", label: "En livraison" },
];

/**
 * Progression d'étape, avec la position GPS jointe au moment du clic. Seule
 * l'étape SUIVANTE est cliquable : pas de saut, pas de retour en arrière
 * (même règle que le serveur).
 */
export function StepButtons({ missionId, current }: { missionId: string; current: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const currentIndex = STEPS.findIndex((s) => s.key === current);

  function send(step: string) {
    setError(null);
    const submit = (lat?: number, lng?: number) => {
      const data = new FormData();
      data.set("mission_id", missionId);
      data.set("step", step);
      if (lat != null) data.set("lat", String(lat));
      if (lng != null) data.set("lng", String(lng));
      start(async () => {
        try {
          const res = await updateDeliveryStep(data);
          if (!res.ok) setError(res.error);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Erreur");
        }
      });
    };

    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (p) => submit(p.coords.latitude, p.coords.longitude),
        () => submit(),
        { timeout: 5000 }
      );
    } else {
      submit();
    }
  }

  return (
    <div className="driver-steps">
      {STEPS.map((step, index) => (
        <button
          key={step.key}
          type="button"
          className={index <= currentIndex ? "driver-step done" : "driver-step"}
          onClick={() => send(step.key)}
          disabled={pending || index !== currentIndex + 1}
        >
          {step.label}
        </button>
      ))}
      {error ? <p className="driver-error">{error}</p> : null}
    </div>
  );
}
