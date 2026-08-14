"use client";

import { useRef, useState, useTransition } from "react";
import { Camera, PenLine, Trash2 } from "lucide-react";
import { submitPod } from "@/app/chauffeur/actions";

/**
 * Preuve de livraison mobile : nom du réceptionnaire, résultat, réserves,
 * signature manuscrite au doigt (canvas → PNG), photos, position GPS.
 */
export function PodCapture({ missionId }: { missionId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState("livre");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const hasSignature = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  function pos(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function down(event: React.PointerEvent<HTMLCanvasElement>) {
    event.preventDefault();
    const ctx = canvasRef.current!.getContext("2d")!;
    const { x, y } = pos(event);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawing.current = true;
    hasSignature.current = true;
  }

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    event.preventDefault();
    const ctx = canvasRef.current!.getContext("2d")!;
    const { x, y } = pos(event);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function up() {
    drawing.current = false;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    hasSignature.current = false;
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (result !== "refuse" && !hasSignature.current) {
      setError("La signature du destinataire est obligatoire.");
      return;
    }

    const data = new FormData(event.currentTarget);
    data.set("mission_id", missionId);
    if (hasSignature.current && canvasRef.current) {
      data.set("signature", canvasRef.current.toDataURL("image/png"));
    }

    const send = () =>
      start(async () => {
        try {
          await submitPod(data);
          setOpen(false);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Erreur lors de l'envoi");
        }
      });

    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          data.set("lat", String(p.coords.latitude));
          data.set("lng", String(p.coords.longitude));
          send();
        },
        () => send(),
        { timeout: 5000 }
      );
    } else {
      send();
    }
  }

  if (!open) {
    return (
      <button type="button" className="driver-button" onClick={() => setOpen(true)}>
        <PenLine size={16} aria-hidden="true" /> Valider la livraison
      </button>
    );
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="pod-form">
      <label className="pod-label">
        Résultat
        <select name="result" value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="livre">Livré</option>
          <option value="livre_reserve">Livré avec réserve</option>
          <option value="refuse">Refusé / non livré</option>
        </select>
      </label>

      {result === "refuse" ? (
        <label className="pod-label">
          Motif
          <select name="failure_reason" defaultValue="Destinataire absent">
            <option>Destinataire absent</option>
            <option>Marchandise refusée</option>
            <option>Adresse introuvable</option>
            <option>Autre</option>
          </select>
        </label>
      ) : (
        <>
          <label className="pod-label">
            Nom du réceptionnaire
            <input name="receiver_name" required placeholder="Nom et prénom" />
          </label>
          <div className="pod-signature">
            <span>Signature du destinataire</span>
            <canvas
              ref={canvasRef}
              width={520}
              height={180}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerLeave={up}
            />
            <button type="button" className="driver-button ghost" onClick={clearSignature}>
              <Trash2 size={14} aria-hidden="true" /> Effacer
            </button>
          </div>
        </>
      )}

      {result === "livre_reserve" ? (
        <label className="pod-label">
          Réserves
          <textarea name="reserves" rows={2} placeholder="Colis abîmé, quantité manquante…" />
        </label>
      ) : null}

      <label className="pod-label">
        <span><Camera size={14} aria-hidden="true" /> Photos (5 max)</span>
        <input name="photos" type="file" accept="image/*" capture="environment" multiple />
      </label>

      {error ? <p className="driver-error">{error}</p> : null}

      <div className="driver-actions">
        <button className="driver-button" type="submit" disabled={pending}>
          {pending ? "Envoi..." : "Enregistrer la preuve"}
        </button>
        <button className="driver-button ghost" type="button" onClick={() => setOpen(false)} disabled={pending}>
          Annuler
        </button>
      </div>
    </form>
  );
}
