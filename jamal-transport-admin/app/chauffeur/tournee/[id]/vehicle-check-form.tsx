"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Camera, CheckCircle2, Fuel, PlayCircle, PackageCheck } from "lucide-react";
import { addFuelEntry, endTourneeWithCheck, startTourneeWithCheck } from "@/app/chauffeur/actions";

const SIDES: { key: "avant" | "droite" | "gauche" | "arriere"; label: string }[] = [
  { key: "avant", label: "Face avant" },
  { key: "droite", label: "Côté droit" },
  { key: "gauche", label: "Côté gauche" },
  { key: "arriere", label: "Arrière" },
];

/** Une case photo : appareil photo du téléphone, aperçu, coche quand c'est pris. */
function PhotoSlot({ name, label, preview, onChange }: { name: string; label: string; preview: string | null; onChange: (f: File | null) => void }) {
  return (
    <label className={`photo-slot ${preview ? "done" : ""}`}>
      {preview ? <img src={preview} alt={label} /> : <Camera size={22} aria-hidden="true" />}
      <span>{label}</span>
      {preview ? <CheckCircle2 size={16} className="photo-slot-check" aria-hidden="true" /> : null}
      <input
        type="file"
        name={name}
        accept="image/*"
        capture="environment"
        required
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
    </label>
  );
}

function usePreviews() {
  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const set = (key: string, file: File | null) =>
    setPreviews((p) => {
      if (p[key]) URL.revokeObjectURL(p[key] as string);
      return { ...p, [key]: file ? URL.createObjectURL(file) : null };
    });
  return { previews, set };
}

/**
 * État des lieux : 4 photos + kilométrage. Au départ il démarre la tournée,
 * au retour il la termine. La position GPS est jointe si le téléphone la donne.
 */
export function VehicleCheckForm({ tourneeId, phase, plate, lastMileage }: { tourneeId: string; phase: "depart" | "retour"; plate: string | null; lastMileage: number | null }) {
  const { previews, set } = usePreviews();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const data = new FormData(e.currentTarget);
    const send = () =>
      start(async () => {
        const res = await (phase === "depart" ? startTourneeWithCheck : endTourneeWithCheck)(data);
        if (!res.ok) setError(res.error);
      });
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (p) => { data.set("lat", String(p.coords.latitude)); data.set("lng", String(p.coords.longitude)); send(); },
        () => send(),
        { timeout: 4000 }
      );
    } else send();
  }

  if (!open) {
    return (
      <button type="button" className={`driver-button ${phase === "retour" ? "secondary" : ""}`} onClick={() => setOpen(true)}>
        {phase === "depart" ? <PlayCircle size={16} aria-hidden="true" /> : <PackageCheck size={16} aria-hidden="true" />}
        {phase === "depart" ? "Démarrer la tournée" : "Terminer la tournée"}
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="check-form" data-no-guard>
      <input type="hidden" name="tournee_id" value={tourneeId} />
      <p className="check-title">
        État des lieux {phase === "depart" ? "de départ" : "de retour"}
        {plate ? <small> · {plate}</small> : null}
      </p>
      <p className="driver-card-meta">Prends les 4 faces du véhicule, puis le compteur.</p>
      <div className="photo-grid">
        {SIDES.map((s) => (
          <PhotoSlot key={s.key} name={`photo_${s.key}`} label={s.label} preview={previews[s.key] ?? null} onChange={(f) => set(s.key, f)} />
        ))}
      </div>
      <label className="check-field">
        <span>Kilométrage {phase === "depart" ? "au départ" : "au retour"} (km)</span>
        <input name="mileage" type="number" inputMode="numeric" min={1} step={1} required placeholder={lastMileage ? String(lastMileage) : "ex : 85 320"} />
        {lastMileage ? <small>Dernier relevé : {lastMileage.toLocaleString("fr-FR")} km</small> : null}
      </label>
      <label className="check-field">
        <span>Remarque (dégât, voyant, propreté…)</span>
        <input name="notes" maxLength={300} placeholder="optionnel" />
      </label>
      {error ? <p className="driver-error">{error}</p> : null}
      <div className="driver-actions">
        <button className="driver-button" type="submit" disabled={pending}>
          {pending ? "Envoi…" : phase === "depart" ? "Valider et démarrer" : "Valider et terminer"}
        </button>
        <button className="driver-button ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/** Plein de carburant : litres, montant, photo de la pompe avant / après. */
export function FuelForm({ tourneeId }: { tourneeId: string }) {
  const { previews, set } = usePreviews();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const data = new FormData(e.currentTarget);
    start(async () => {
      const res = await addFuelEntry(data);
      if (!res.ok) setError(res.error);
      else setOpen(false);
    });
  }

  if (!open) {
    return (
      <button type="button" className="driver-button ghost" onClick={() => setOpen(true)}>
        <Fuel size={16} aria-hidden="true" /> Ajouter un plein
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="check-form" data-no-guard>
      <input type="hidden" name="tournee_id" value={tourneeId} />
      <p className="check-title">Plein de carburant</p>
      <div className="photo-grid two">
        <PhotoSlot name="photo_before" label="Pompe avant" preview={previews.before ?? null} onChange={(f) => set("before", f)} />
        <PhotoSlot name="photo_after" label="Pompe après" preview={previews.after ?? null} onChange={(f) => set("after", f)} />
      </div>
      <div className="check-row">
        <label className="check-field">
          <span>Litres</span>
          <input name="liters" type="number" inputMode="decimal" min={0.1} step={0.01} required placeholder="ex : 52,30" />
        </label>
        <label className="check-field">
          <span>Montant (€)</span>
          <input name="amount" type="number" inputMode="decimal" min={0} step={0.01} placeholder="ex : 89,90" />
        </label>
      </div>
      <label className="check-field">
        <span>Kilométrage au moment du plein</span>
        <input name="mileage" type="number" inputMode="numeric" min={1} step={1} placeholder="optionnel" />
      </label>
      {error ? <p className="driver-error">{error}</p> : null}
      <div className="driver-actions">
        <button className="driver-button" type="submit" disabled={pending}>{pending ? "Envoi…" : "Enregistrer le plein"}</button>
        <button className="driver-button ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>Annuler</button>
      </div>
    </form>
  );
}
