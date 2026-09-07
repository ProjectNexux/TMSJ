"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Circle, Crosshair, MapPin, RefreshCw, Truck, XCircle } from "lucide-react";
import type { PublicTracking } from "@/lib/tracking";

const POLL_MS = 30_000;
const STEPS = [
  { key: "a_enlever", label: "À enlever" },
  { key: "enleve", label: "Enlevé" },
  { key: "en_transit", label: "En transit" },
  { key: "en_livraison", label: "En livraison" },
  { key: "livre", label: "Livré" },
];

function formatWhen(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

function minutesAgo(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
}

function isFinal(t: PublicTracking) {
  return t.failed || t.delivery_status === "livre";
}

/* ── Leaflet chargé depuis le CDN (aucune dépendance npm) ─────────────────── */

const LEAFLET_CSS = "/vendor/leaflet/leaflet.css"; // copie locale (public/vendor/leaflet), pas de CDN
const LEAFLET_JS = "/vendor/leaflet/leaflet.js";
const MAP_ZOOM = 13;

/** Sous-ensemble de l'API Leaflet utilisé ici (pas de @types/leaflet). */
type LeafletLatLng = [number, number];
type LeafletMarker = {
  setLatLng(latlng: LeafletLatLng): LeafletMarker;
  bindPopup(html: string): LeafletMarker;
  setPopupContent(html: string): LeafletMarker;
  addTo(map: LeafletMap): LeafletMarker;
};
type LeafletMap = {
  setView(center: LeafletLatLng, zoom: number, options?: { animate?: boolean }): LeafletMap;
  panTo(center: LeafletLatLng, options?: { animate?: boolean }): LeafletMap;
  getZoom(): number;
  remove(): void;
  invalidateSize(): LeafletMap;
};
type LeafletStatic = {
  map(el: HTMLElement, options?: Record<string, unknown>): LeafletMap;
  tileLayer(url: string, options?: Record<string, unknown>): { addTo(map: LeafletMap): unknown };
  marker(latlng: LeafletLatLng, options?: Record<string, unknown>): LeafletMarker;
};

declare global {
  interface Window {
    L?: LeafletStatic;
  }
}

let leafletLoading: Promise<LeafletStatic> | null = null;

/** Injecte une seule fois la feuille de style et le script Leaflet. */
function loadLeaflet(): Promise<LeafletStatic> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.L) return Promise.resolve(window.L);
  if (leafletLoading) return leafletLoading;

  leafletLoading = new Promise<LeafletStatic>((resolve, reject) => {
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = LEAFLET_CSS;
      link.crossOrigin = "";
      document.head.appendChild(link);
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${LEAFLET_JS}"]`);
    const script = existing ?? document.createElement("script");
    const done = () => (window.L ? resolve(window.L) : reject(new Error("Leaflet indisponible")));
    script.addEventListener("load", done);
    script.addEventListener("error", () => {
      leafletLoading = null;
      reject(new Error("Leaflet indisponible"));
    });
    if (!existing) {
      script.src = LEAFLET_JS;
      script.async = true;
      script.crossOrigin = "";
      document.head.appendChild(script);
    }
  });
  return leafletLoading;
}

function popupHtml(at: string | null) {
  const ago = minutesAgo(at);
  return `Chauffeur · ${ago === null ? "position récente" : ago === 0 ? "à l'instant" : `il y a ${ago} min`}`;
}

/**
 * Carte OpenStreetMap avec la position du chauffeur. La carte est créée une
 * seule fois ; à chaque rafraîchissement seul le marqueur bouge.
 */
function TrackingMap({ position }: { position: { lat: number; lng: number; at: string | null } }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const positionRef = useRef(position);
  const [failed, setFailed] = useState(false);
  positionRef.current = position;

  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || !containerRef.current || mapRef.current) return;
        const p = positionRef.current;
        const map = L.map(containerRef.current, { zoomControl: true, attributionControl: true });
        map.setView([p.lat, p.lng], MAP_ZOOM);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(map);
        const marker = L.marker([p.lat, p.lng], { title: "Chauffeur" }).bindPopup(popupHtml(p.at)).addTo(map);
        mapRef.current = map;
        markerRef.current = marker;
        // Le conteneur peut avoir été dimensionné après la création.
        window.setTimeout(() => map.invalidateSize(), 0);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // Nouvelle position : on déplace le marqueur sans recréer la carte.
  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    marker.setLatLng([position.lat, position.lng]);
    marker.setPopupContent(popupHtml(position.at));
  }, [position.lat, position.lng, position.at]);

  const recenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([positionRef.current.lat, positionRef.current.lng], MAP_ZOOM, { animate: true });
  }, []);

  if (failed) {
    return (
      <p className="tracking-position">
        <MapPin size={14} aria-hidden="true" />
        Carte indisponible ·{" "}
        <a
          href={`https://www.openstreetmap.org/?mlat=${position.lat}&mlon=${position.lng}#map=${MAP_ZOOM}/${position.lat}/${position.lng}`}
          target="_blank"
          rel="noreferrer"
        >
          Ouvrir dans OpenStreetMap
        </a>
      </p>
    );
  }

  return (
    <div className="tracking-map-wrap">
      <div ref={containerRef} className="tracking-map" role="img" aria-label="Position du chauffeur sur la carte" />
      <button type="button" className="tracking-map-recenter" onClick={recenter} title="Recentrer sur le chauffeur">
        <Crosshair size={13} aria-hidden="true" /> Recentrer
      </button>
    </div>
  );
}

/**
 * Vue de suivi qui se met à jour seule toutes les 30 s, et s'arrête d'elle-
 * même dès que la livraison est terminée (livrée ou en échec) : pas de
 * requête inutile sur une page publique qui peut rester ouverte des heures.
 */
export function TrackingLive({ initial, token }: { initial: PublicTracking; token: string }) {
  const [t, setT] = useState<PublicTracking>(initial);
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [live, setLive] = useState(!isFinal(initial));

  useEffect(() => {
    if (!live) return;
    let cancelled = false;

    const tick = async () => {
      try {
        const res = await fetch(`/api/suivi/${encodeURIComponent(token)}`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const next = (await res.json()) as PublicTracking;
        if (cancelled) return;
        setT(next);
        setRefreshedAt(new Date());
        if (isFinal(next)) setLive(false);
      } catch {
        /* réseau indisponible : on réessaiera au prochain tick */
      }
    };

    const id = window.setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [live, token]);

  return (
    <div className="tracking-card">
      <header className="tracking-head">
        <span className="tracking-logo"><Truck size={20} aria-hidden="true" /></span>
        <div>
          <h1>Suivi de votre livraison</h1>
          <p>Référence {t.reference}</p>
        </div>
      </header>

      <div className={t.failed ? "tracking-status failed" : "tracking-status"}>
        {t.failed ? <XCircle size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
        <strong>{t.status_label}</strong>
        {t.delivered_at ? <span>le {formatWhen(t.delivered_at)}</span> : null}
      </div>

      {!t.failed ? (
        <ol className="tracking-steps">
          {STEPS.map((step, index) => (
            <li key={step.key} className={index <= t.step_index ? "done" : ""}>
              {index <= t.step_index ? <CheckCircle2 size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
              <span>{step.label}</span>
            </li>
          ))}
        </ol>
      ) : null}

      <dl className="tracking-info">
        <div><dt>Enlèvement</dt><dd>{t.pickup_city}</dd></div>
        <div><dt>Livraison</dt><dd>{t.delivery_city}</dd></div>
        <div><dt>Date prévue</dt><dd>{t.scheduled_date}{t.scheduled_time ? ` · ${t.scheduled_time}` : ""}</dd></div>
        {t.eta ? <div><dt>Arrivée estimée</dt><dd>{formatWhen(t.eta)} <small>(estimation)</small></dd></div> : null}
      </dl>

      {t.position ? (
        <>
          <p className="tracking-position">
            <MapPin size={14} aria-hidden="true" />
            Véhicule en route · position mise à jour {formatWhen(t.position.at)}
          </p>
          <TrackingMap position={t.position} />
        </>
      ) : null}

      {t.events.length > 0 ? (
        <div className="tracking-events">
          <h2>Historique</h2>
          <ul>
            {t.events.map((e, i) => (
              <li key={`${e.at}-${i}`}><span>{formatWhen(e.at)}</span> {e.label}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="tracking-footer">
        {live ? (
          <>
            <RefreshCw size={12} aria-hidden="true" /> Mise à jour automatique
            {refreshedAt ? ` · ${formatWhen(refreshedAt.toISOString())}` : ""}
          </>
        ) : (
          "Livraison terminée — cette page ne se met plus à jour."
        )}
        <br />
        Ce lien de suivi est personnel — ne le partagez qu&apos;avec les personnes concernées.
      </p>
    </div>
  );
}
