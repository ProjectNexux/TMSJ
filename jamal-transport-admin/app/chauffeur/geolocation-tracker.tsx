"use client";

import { useEffect, useState } from "react";
import { MapPin, MapPinOff } from "lucide-react";
import { pushDriverPosition } from "./actions";

/**
 * Envoie la position du chauffeur au maximum toutes les 60 s, en ignorant les
 * relevés trop imprécis (> 250 m). Le chauffeur voit toujours l'état du suivi.
 */
export function GeolocationTracker() {
  const [state, setState] = useState<"init" | "on" | "denied" | "unsupported">("init");

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setState("unsupported");
      return;
    }

    let lastSent = 0;
    const id = navigator.geolocation.watchPosition(
      (position) => {
        setState("on");
        if (position.coords.accuracy > 250) return;
        const now = Date.now();
        if (now - lastSent < 60_000) return;
        lastSent = now;
        const speed = position.coords.speed != null ? position.coords.speed * 3.6 : undefined;
        void pushDriverPosition(position.coords.latitude, position.coords.longitude, speed);
      },
      () => setState("denied"),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 }
    );

    return () => navigator.geolocation.clearWatch(id);
  }, []);

  if (state === "on") {
    return (
      <p className="driver-geo ok">
        <MapPin size={14} aria-hidden="true" /> Suivi de position actif
      </p>
    );
  }
  if (state === "denied" || state === "unsupported") {
    return (
      <p className="driver-geo off">
        <MapPinOff size={14} aria-hidden="true" /> Position désactivée — l'exploitation ne peut pas te suivre
      </p>
    );
  }
  return null;
}
