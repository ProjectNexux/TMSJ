"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlarmClock,
  BadgeCheck,
  BellRing,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  FileCheck2,
  Globe2,
  Handshake,
  LayoutDashboard,
  Contact,
  LogOut,
  PackageCheck,
  MapPin,
  FileSpreadsheet,
  ReceiptText,
  Route,
  Search,
  ShieldCheck,
  Tags,
  TrendingUp,
  Wallet,
  Truck,
  UsersRound
} from "lucide-react";

const navigation = [
  { href: "/hub", label: "Hub du groupe", icon: Globe2 },
  { href: "/", label: "Tableau de bord", icon: LayoutDashboard },
  { href: "/societes", label: "Societes", icon: Building2 },
  { href: "/sites", label: "Sites", icon: MapPin },
  { href: "/social", label: "Social", icon: UsersRound },
  { href: "/vehicules", label: "Vehicules", icon: Truck },
  { href: "/planning", label: "Planning", icon: CalendarDays },
  { href: "/tournees", label: "Tournees", icon: Route },
  { href: "/missions", label: "Missions", icon: PackageCheck },
  { href: "/clients", label: "Clients", icon: Contact },
  { href: "/tarifs", label: "Tarifs", icon: Tags },
  { href: "/documents", label: "Documents", icon: FileCheck2 },
  { href: "/facturation", label: "Facturation", icon: FileSpreadsheet },
  { href: "/tresorerie", label: "Tresorerie", icon: Wallet },
  { href: "/rentabilite", label: "Rentabilite", icon: TrendingUp },
  { href: "/recouvrement", label: "Recouvrement", icon: AlarmClock },
  { href: "/comptabilite", label: "Comptabilite", icon: ReceiptText },
  { href: "/sous-traitance", label: "Sous-traitance", icon: Handshake },
  { href: "/pilotage", label: "Pilotage", icon: ClipboardList },
  { href: "/conformite", label: "Conformite", icon: BadgeCheck },
  { href: "/notifications", label: "Notifications", icon: BellRing },
  { href: "/audit", label: "Journal d'audit", icon: ShieldCheck }
];

const companyOptions = [
  { id: "all", label: "Toutes les societes", detail: "Vue consolidee", color: "#ffffff", sites: "5 sites", scope: "Rungis sous pilotage" },
  { id: "nexroute", label: "NexRoute", detail: "Villeneuve-la-Garenne", color: "#2563eb", sites: "1 site", scope: "IDF Nord" },
  { id: "direct-trans", label: "Direct Trans", detail: "Vitry-sur-Seine et Rungis", color: "#059669", sites: "2 sites", scope: "Rungis sous pilotage" },
  { id: "vecta-express", label: "Vecta Express", detail: "Antibes et Castres", color: "#ea580c", sites: "2 sites", scope: "PACA et Occitanie" }
];

export function AppShell({ children, userName }: { children: ReactNode; userName?: string | null }) {
  const pathname = usePathname();
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState("all");
  const companyMenuRef = useRef<HTMLDivElement>(null);
  const selectedCompany = companyOptions.find((company) => company.id === selectedCompanyId) ?? companyOptions[0];
  const isBareLayout =
    pathname === "/login" || pathname.startsWith("/chauffeur") || pathname.startsWith("/suivi");

  useEffect(() => {
    const savedCompanyId = window.localStorage.getItem("jamal-selected-company");
    if (savedCompanyId && companyOptions.some((company) => company.id === savedCompanyId)) {
      setSelectedCompanyId(savedCompanyId);
    }
  }, []);

  useEffect(() => {
    if (!companyMenuOpen) return;

    function closeOnOutsideClick(event: PointerEvent) {
      if (!companyMenuRef.current?.contains(event.target as Node)) {
        setCompanyMenuOpen(false);
      }
    }

    window.addEventListener("pointerdown", closeOnOutsideClick);
    return () => window.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [companyMenuOpen]);

  function selectCompany(companyId: string) {
    setSelectedCompanyId(companyId);
    window.localStorage.setItem("jamal-selected-company", companyId);
    setCompanyMenuOpen(false);
  }

  if (isBareLayout) {
    return <>{children}</>;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="company-switcher" ref={companyMenuRef}>
          <button
            type="button"
            className="brand company-trigger"
            aria-haspopup="listbox"
            aria-expanded={companyMenuOpen}
            onClick={() => setCompanyMenuOpen((open) => !open)}
          >
            <span className="brand-mark">JT</span>
            <span>
              <strong>Jamal Transport</strong>
              <small>{selectedCompany.label}</small>
            </span>
            <ChevronDown size={17} aria-hidden="true" />
          </button>

          {companyMenuOpen ? (
            <div className="company-menu" role="listbox" aria-label="Choisir une societe">
              {companyOptions.map((company) => (
                <button
                  type="button"
                  key={company.id}
                  className="company-option"
                  role="option"
                  aria-selected={company.id === selectedCompanyId}
                  onClick={() => selectCompany(company.id)}
                >
                  <span className="company-option-dot" style={{ backgroundColor: company.color }} />
                  <span>
                    <strong>{company.label}</strong>
                    <small>{company.detail}</small>
                  </span>
                  {company.id === selectedCompanyId ? <Check size={16} aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <nav className="nav-list" aria-label="Navigation principale">
          {navigation.map((item) => {
            const Icon = item.icon;
            const active = item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link href={item.href} key={item.href} className={active ? "nav-link active" : "nav-link"}>
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div>
            <strong>{selectedCompany.label}</strong>
            <span>{selectedCompany.sites}</span>
            <span>{selectedCompany.scope}</span>
          </div>
          <form action="/recherche" method="get" className="topbar-search">
            <Search size={15} aria-hidden="true" />
            <input name="q" placeholder="Rechercher…" aria-label="Recherche globale" />
          </form>
          <div className="topbar-right">
            {userName ? <span className="topbar-user">{userName}</span> : null}
            <span className="topbar-badge">Transport &lt; 3,5T</span>
            <form action="/login/signout" method="post">
              <button className="logout-button" type="submit" title="Se deconnecter">
                <LogOut size={16} aria-hidden="true" />
              </button>
            </form>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
