"use client";

import { useRef, useState, useTransition } from "react";
import { Camera, PenLine, ScanBarcode, Trash2 } from "lucide-react";
import { submitPod } from "@/app/chauffeur/actions";

/**
 * Preuve de livraison mobile : nom du réceptionnaire, résultat, réserves,
 * signature manuscrite au doigt (canvas → PNG), photos, position GPS.
 */
export function PodCapture({ missionId }: { missionId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState("livre");
  const [barcodes, setBarcodes] = useState<string[]>([]);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scanning, setScanning] = useState(false);

  function addBarcode(raw: string) {
    const code = raw.trim();
    if (!code || barcodes.includes(code)) return;
    setBarcodes((list) => [...list, code].slice(0, 20));
    setBarcodeInput("");
  }

  /**
   * Scan avec l'appareil photo quand le téléphone le permet (API
   * BarcodeDetector, Chrome Android). Sinon la saisie manuelle reste
   * disponible juste à côté — pas de dépendance, pas de blocage.
   */
  async function scanWithCamera() {
    const Detector = (window as unknown as { BarcodeDetector?: new (o?: object) => { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector) {
      setError("Scan caméra non disponible sur cet appareil — saisis le code à la main.");
      return;
    }
    setScanning(true);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      const detector = new Detector({ formats: ["ean_13", "code_128", "qr_code", "ean_8", "code_39"] });
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const found = await detector.detect(video);
        if (found.length > 0) {
          addBarcode(found[0].rawValue);
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      setError("Impossible d'ouvrir la caméra — saisis le code à la main.");
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      setScanning(false);
    }
  }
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

  const failed = result === "refuse" || result === "absent";
  const needsReserves = result === "livre_reserve" || result === "partiel";

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    // Client absent ou refus : personne pour signer. Sinon la signature est obligatoire.
    if (!failed && !hasSignature.current) {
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
          const res = await submitPod(data);
          // Erreur métier renvoyée : le formulaire reste ouvert avec le message.
          if (!res.ok) {
            setError(res.error);
            return;
          }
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
    <form ref={formRef} onSubmit={handleSubmit} className="pod-form" data-no-guard>
      <label className="pod-label">
        Résultat
        <select name="result" value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="livre">Livré</option>
          <option value="livre_reserve">Livré avec réserve</option>
          <option value="partiel">Livraison partielle (réserves obligatoires)</option>
          <option value="absent">Client absent — non livré</option>
          <option value="refuse">Refusé / non livré</option>
        </select>
      </label>

      {result === "absent" ? (
        <p className="pod-label">Personne sur place : la mission passe en échec (« client absent »), l'exploitation la représentera.</p>
      ) : result === "refuse" ? (
        <label className="pod-label">
          Motif
          <select name="failure_reason" defaultValue="Marchandise refusée">
            <option value="Marchandise refusee">Marchandise refusée</option>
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

      {needsReserves ? (
        <label className="pod-label">
          Réserves{result === "partiel" ? " (ce qui n'a pas été livré)" : ""}
          <textarea name="reserves" rows={2} placeholder="Colis abîmé, quantité manquante…" required />
        </label>
      ) : null}

      <label className="pod-label">
        <span><Camera size={14} aria-hidden="true" /> Photos (5 max)</span>
        <input name="photos" type="file" accept="image/*" capture="environment" multiple />
      </label>

      <div className="pod-label">
        <span><ScanBarcode size={14} aria-hidden="true" /> Codes-barres des colis (facultatif)</span>
        <div className="driver-actions">
          <input
            value={barcodeInput}
            onChange={(e) => setBarcodeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addBarcode(barcodeInput);
              }
            }}
            placeholder="Saisir ou scanner"
            inputMode="numeric"
            aria-label="Code-barres"
          />
          <button type="button" className="driver-button ghost" onClick={() => addBarcode(barcodeInput)}>Ajouter</button>
          <button type="button" className="driver-button ghost" onClick={scanWithCamera} disabled={scanning}>
            {scanning ? "Scan…" : "Scanner"}
          </button>
        </div>
        {barcodes.length > 0 ? (
          <ul className="pod-barcodes">
            {barcodes.map((code) => (
              <li key={code}>
                <code>{code}</code>
                <button type="button" onClick={() => setBarcodes((l) => l.filter((c) => c !== code))} aria-label={`Retirer ${code}`}>×</button>
              </li>
            ))}
          </ul>
        ) : null}
        <input type="hidden" name="barcodes" value={barcodes.join("\n")} />
      </div>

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
