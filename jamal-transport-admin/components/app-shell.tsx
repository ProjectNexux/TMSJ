"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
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
  Menu,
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
  UserCog,
  UsersRound,
  X
} from "lucide-react";
import { ALL_MODULES, type AppModule } from "@/lib/roles";
import { setCompanyView } from "@/app/company-view-actions";

/**
 * NAVIGATION — l'ordre suit le déroulé réel d'une journée d'exploitation.
 *
 * On descend la barre latérale comme on avance dans le métier :
 *   1. PILOTER      je regarde où j'en suis et ce que j'ai à traiter ;
 *   2. COMMERCIAL   qui je livre et à quel prix ;
 *   3. EXPLOITATION j'organise la semaine, puis les tournées, puis les livraisons ;
 *   4. RESSOURCES   avec quels camions, quels chauffeurs, et suis-je en règle ;
 *   5. ARGENT       je facture, je relance, j'encaisse, je compte, j'analyse ;
 *   6. RÉGLAGES     la structure du groupe et les accès, qu'on touche rarement.
 *
 * Un titre de section disparaît automatiquement si aucun de ses écrans n'est
 * activé sur le compte (modules) — pas de rubrique vide.
 */
type NavItem = { href: string; label: string; icon: typeof Globe2; module?: AppModule };
type NavSection = { title: string; items: NavItem[] };

const navigationSections: NavSection[] = [
  {
    title: "Piloter",
    items: [
      { href: "/hub", label: "Hub du groupe", icon: Globe2 },
      { href: "/", label: "Tableau de bord", icon: LayoutDashboard },
      { href: "/notifications", label: "Notifications", icon: BellRing },
      { href: "/pilotage", label: "Tâches et priorités", icon: ClipboardList, module: "exploitation" }
    ]
  },
  {
    title: "Commercial",
    items: [
      { href: "/clients", label: "Clients", icon: Contact, module: "exploitation" },
      { href: "/tarifs", label: "Tarifs", icon: Tags, module: "finance" }
    ]
  },
  {
    title: "Exploitation",
    items: [
      { href: "/planning", label: "Planning", icon: CalendarDays, module: "exploitation" },
      { href: "/tournees", label: "Tournées", icon: Route, module: "exploitation" },
      { href: "/missions", label: "Missions", icon: PackageCheck, module: "exploitation" },
      { href: "/sous-traitance", label: "Sous-traitance", icon: Handshake, module: "sous_traitance" }
    ]
  },
  {
    title: "Ressources",
    items: [
      { href: "/vehicules", label: "Véhicules", icon: Truck, module: "flotte" },
      { href: "/social", label: "Social", icon: UsersRound, module: "social" },
      { href: "/conformite", label: "Conformité", icon: BadgeCheck, module: "conformite" },
      { href: "/documents", label: "Documents", icon: FileCheck2, module: "exploitation" }
    ]
  },
  {
    title: "Argent",
    items: [
      { href: "/facturation", label: "Facturation", icon: FileSpreadsheet, module: "finance" },
      { href: "/recouvrement", label: "Recouvrement", icon: AlarmClock, module: "finance" },
      { href: "/tresorerie", label: "Trésorerie", icon: Wallet, module: "finance" },
      { href: "/comptabilite", label: "Comptabilité", icon: ReceiptText, module: "finance" },
      { href: "/rentabilite", label: "Rentabilité", icon: TrendingUp, module: "finance" }
    ]
  },
  {
    title: "Réglages",
    items: [
      { href: "/societes", label: "Sociétés", icon: Building2 },
      { href: "/sites", label: "Sites", icon: MapPin },
      { href: "/admin/utilisateurs", label: "Comptes et rôles", icon: UserCog, module: "admin" },
      { href: "/audit", label: "Journal d'audit", icon: ShieldCheck, module: "finance" }
    ]
  }
];

/** Société telle que passée par le layout racine (données réelles, jamais en dur). */
export type ShellCompany = { id: string; name: string; color: string };

export function AppShell({
  children,
  userName,
  roleLabel,
  modules = ALL_MODULES,
  companies = [],
  canSwitchCompany = false,
  viewCompanyId = null,
}: {
  children: ReactNode;
  userName?: string | null;
  roleLabel?: string | null;
  /** Modules activés sur le compte ; /hub et / sont toujours visibles. */
  modules?: AppModule[];
  /** Sociétés visibles : toutes pour le gérant de groupe, la sienne sinon. */
  companies?: ShellCompany[];
  /** Vrai pour le gérant de groupe : le sélecteur est un vrai filtre de vue (cookie). */
  canSwitchCompany?: boolean;
  /** Société de la vue courante (cookie) ou du périmètre imposé ; null = tout le groupe. */
  viewCompanyId?: string | null;
}) {
  // Le menu ne montre que les modules activés sur le compte ; la protection
  // réelle est côté serveur (gardes de page et d'action).
  // Sections dont au moins un écran est activé sur ce compte.
  const visibleSections = navigationSections
    .map((section) => ({ ...section, items: section.items.filter((i) => !i.module || modules.includes(i.module)) }))
    .filter((section) => section.items.length > 0);
  const pathname = usePathname();
  const router = useRouter();
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const companyMenuRef = useRef<HTMLDivElement>(null);
  const selectedCompany = companies.find((c) => c.id === viewCompanyId) ?? null;
  // Libellé d'en-tête : société vue / imposée, sinon le groupe entier.
  const headerLabel = selectedCompany?.name ?? (canSwitchCompany ? "Toutes les sociétés" : null);
  const isBareLayout =
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/chauffeur") ||
    pathname.startsWith("/suivi") ||
    pathname.startsWith("/compte-en-attente");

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

  // Mobile : le menu se referme à chaque changement de page.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // Tiroir ouvert : Échap le referme et la page ne défile plus derrière lui.
  useEffect(() => {
    if (!navOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setNavOpen(false);
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [navOpen]);

  /**
   * Choix d'une société (gérant de groupe) : le cookie de vue est posé côté
   * serveur (app/company-view-actions.ts), puis l'écran est rafraîchi pour
   * que listes et indicateurs reflètent le nouveau périmètre.
   */
  function selectCompany(companyId: string) {
    setCompanyMenuOpen(false);
    if (companyId === (viewCompanyId ?? "")) return;
    startTransition(async () => {
      await setCompanyView(companyId);
      router.refresh();
    });
  }

  if (isBareLayout) {
    return <>{children}</>;
  }

  return (
    <div className={navOpen ? "app-shell nav-open" : "app-shell"}>
      {/* Voile : referme le tiroir mobile d'un clic à côté. */}
      <button
        type="button"
        className="nav-overlay"
        aria-label="Fermer le menu"
        tabIndex={navOpen ? 0 : -1}
        onClick={() => setNavOpen(false)}
      />
      <aside className="sidebar" id="sidebar-nav-panel">
        <div className="company-switcher" ref={companyMenuRef}>
          {canSwitchCompany ? (
            <button
              type="button"
              className="brand company-trigger"
              aria-haspopup="listbox"
              aria-expanded={companyMenuOpen}
              aria-busy={pending}
              disabled={pending}
              onClick={() => setCompanyMenuOpen((open) => !open)}
            >
              <span className="brand-mark">JT</span>
              <span>
                <strong>Jamal Transport</strong>
                <small>{headerLabel}</small>
              </span>
              <ChevronDown size={17} aria-hidden="true" />
            </button>
          ) : (
            <div className="brand">
              <span className="brand-mark">JT</span>
              <span>
                <strong>Jamal Transport</strong>
                {selectedCompany ? <small>{selectedCompany.name}</small> : null}
              </span>
            </div>
          )}

          {canSwitchCompany && companyMenuOpen ? (
            <div className="company-menu" role="listbox" aria-label="Choisir une société">
              <button
                type="button"
                className="company-option"
                role="option"
                aria-selected={!viewCompanyId}
                onClick={() => selectCompany("")}
              >
                <span className="company-option-dot" style={{ backgroundColor: "#ffffff" }} />
                <span>
                  <strong>Toutes les sociétés</strong>
                  <small>Vue consolidée du groupe</small>
                </span>
                {!viewCompanyId ? <Check size={16} aria-hidden="true" /> : null}
              </button>
              {companies.map((company) => (
                <button
                  type="button"
                  key={company.id}
                  className="company-option"
                  role="option"
                  aria-selected={company.id === viewCompanyId}
                  onClick={() => selectCompany(company.id)}
                >
                  <span className="company-option-dot" style={{ backgroundColor: company.color }} />
                  <span>
                    <strong>{company.name}</strong>
                  </span>
                  {company.id === viewCompanyId ? <Check size={16} aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <nav className="nav-list" id="sidebar-nav" aria-label="Navigation principale">
          {visibleSections.map((section) => (
            <div className="nav-section" key={section.title}>
              <p className="nav-section-title">{section.title}</p>
              {section.items.map((item) => {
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
            </div>
          ))}
        </nav>
      </aside>

      <div className="workspace">
        <header className="topbar">
          {/* Navigation mobile : bouton dans la barre, tiroir + voile (globals.css). */}
          <button
            type="button"
            className="nav-burger"
            aria-label={navOpen ? "Fermer le menu" : "Ouvrir le menu"}
            aria-expanded={navOpen}
            aria-controls="sidebar-nav-panel"
            onClick={() => setNavOpen((open) => !open)}
          >
            {navOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            <span>Menu</span>
          </button>
          <div>
            {headerLabel ? <strong>{headerLabel}</strong> : null}
            {/* Le filtre société ne doit pas être un simple constat : on sort de
                la vue filtrée d'un clic, là où l'utilisateur lit le message. */}
            {selectedCompany && canSwitchCompany ? (
              <button
                type="button"
                className="view-filter-reset"
                onClick={() => selectCompany("")}
                disabled={pending}
                title="Revenir à la vue consolidée du groupe"
              >
                <Globe2 size={13} aria-hidden="true" />
                Vue filtrée · voir tout le groupe
              </button>
            ) : null}
          </div>
          <form action="/recherche" method="get" className="topbar-search" data-no-guard>
            <Search size={15} aria-hidden="true" />
            <input name="q" placeholder="Rechercher…" aria-label="Recherche globale" />
          </form>
          <div className="topbar-right">
            {userName ? (
              <span className="topbar-user" title={roleLabel ?? undefined}>
                {userName}
                {roleLabel ? <small> · {roleLabel}</small> : null}
              </span>
            ) : null}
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
