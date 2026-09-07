import { Navigation } from "lucide-react";

/**
 * Trois liens de guidage vers une adresse — Waze, Google Maps, Plans (Apple).
 * Le chauffeur choisit son GPS ; chaque lien s'ouvre dans l'application
 * correspondante si elle est installée, sinon dans le navigateur.
 */
export function NavLinks({ address, city, className }: { address?: string | null; city?: string | null; className?: string }) {
  const destination = [address, city].filter((p) => p && p.trim()).join(", ").trim();
  if (!destination) return null;
  const q = encodeURIComponent(destination);

  const links = [
    { label: "Waze", href: `https://waze.com/ul?q=${q}&navigate=yes` },
    { label: "Google Maps", href: `https://www.google.com/maps/dir/?api=1&destination=${q}` },
    { label: "Plans", href: `https://maps.apple.com/?daddr=${q}` },
  ];

  return (
    <span className={className ? `nav-links ${className}` : "nav-links"} style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}>
      {links.map((l) => (
        <a
          key={l.label}
          href={l.href}
          target="_blank"
          rel="noreferrer"
          className="driver-button ghost"
          style={{ padding: "6px 10px", fontSize: "0.78rem", textDecoration: "none" }}
          title={`Ouvrir ${destination} dans ${l.label}`}
        >
          <Navigation size={13} aria-hidden="true" />
          {l.label}
        </a>
      ))}
    </span>
  );
}
