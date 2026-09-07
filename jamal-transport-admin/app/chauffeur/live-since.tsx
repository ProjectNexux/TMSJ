"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { fmt, type ActivityKind } from "@/lib/driving-time";

function elapsed(since: string, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(since)) / 60000));
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h === 0 ? `${m} min` : `${h} h ${String(m).padStart(2, "0")}`;
}

/** « depuis 1 h 12 » qui avance à la minute, sans recharger la page. */
export function LiveSince({ since }: { since: string | null }) {
  // Calculé côté navigateur seulement : le serveur et le client n'ont pas la
  // même horloge, ce qui ferait une erreur d'hydratation.
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!since) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [since]);

  if (!since) return <span className="activity-since">—</span>;
  const startedAt = new Date(since).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  return (
    <span className="activity-since" title={`Depuis ${startedAt}`}>
      {now === null ? `depuis ${startedAt}` : `depuis ${elapsed(since, now)}`}
    </span>
  );
}

export type MetersSnapshot = {
  current: ActivityKind | null;
  /** Minutes restantes au moment du rendu serveur. */
  minutes_before_break: number;
  minutes_left_today: number;
  /** Minutes déjà faites (journée / semaine) au moment du rendu serveur. */
  today_metric: number;
  week_metric: number;
  /** L'activité en cours compte-t-elle dans le plafond (conduite ; travail en VUL) ? */
  counts_now: boolean;
  break_min: number;
  weekly_max_min: number;
};

/**
 * Compteurs « Pause dans », « Reste aujourd'hui », « Semaine » qui décomptent
 * côté client depuis le rendu (toutes les 30 s) : l'alerte pause se déclenche
 * sans recharger la page. Le serveur reste la référence — RefreshTicker le
 * resynchronise chaque minute.
 */
export function ActivityMeters({ snap }: { snap: MetersSnapshot }) {
  const ref = useRef<HTMLDivElement>(null);
  // Minutes écoulées depuis le montage (pas depuis l'heure serveur : les deux
  // horloges peuvent différer).
  const [gone, setGone] = useState(0);

  useEffect(() => {
    const mountedAt = Date.now();
    setGone(0);
    if (!snap.counts_now) return;
    const id = window.setInterval(() => setGone((Date.now() - mountedAt) / 60000), 30_000);
    return () => window.clearInterval(id);
  }, [snap]);

  const add = snap.counts_now ? gone : 0;
  const beforeBreak = Math.max(0, snap.minutes_before_break - add);
  const leftToday = Math.max(0, snap.minutes_left_today - add);
  const breakDue = snap.current !== null && snap.current !== "repos" && snap.current !== "disponibilite" && beforeBreak === 0;
  const dayDone = leftToday === 0;

  // L'état d'alerte colore toute la barre (section parente rendue côté serveur).
  useEffect(() => {
    ref.current?.closest(".activity-bar")?.classList.toggle("alert", breakDue || dayDone);
  }, [breakDue, dayDone]);

  return (
    <div className="activity-meters" ref={ref} aria-live="polite">
      <span className={breakDue ? "danger" : ""}>
        {breakDue ? "Pause obligatoire maintenant" : `Pause dans ${fmt(beforeBreak)}`}
        <small> · {snap.break_min} min minimum</small>
      </span>
      <span className={dayDone ? "danger" : ""}>
        {dayDone ? "Journée au maximum" : `Reste ${fmt(leftToday)} aujourd'hui`}
        <small> · {fmt(snap.today_metric + add)} faites</small>
      </span>
      <span>
        Semaine : {fmt(snap.week_metric + add)}
        <small> / {fmt(snap.weekly_max_min)}</small>
      </span>
    </div>
  );
}

/**
 * Resynchronise le portail avec le serveur toutes les 60 s (et au retour sur
 * l'onglet), seulement quand l'onglet est visible : pas de requêtes inutiles
 * téléphone en poche.
 */
export function RefreshTicker({ everyMs = 60_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = window.setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router, everyMs]);
  return null;
}
