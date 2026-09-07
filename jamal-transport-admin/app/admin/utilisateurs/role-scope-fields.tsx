"use client";

import { useState } from "react";
import {
  ALL_MODULES,
  MODULE_HELP,
  MODULE_LABELS,
  ROLE_DEFAULT_MODULES,
  ROLE_LABELS,
  type AppModule,
  type AppRole,
} from "@/lib/roles";

type Option = { id: string; label: string };

/**
 * Rôle + périmètre + modules, en un seul geste : le champ société n'apparaît
 * que pour un gérant de société, le champ site pour un chef de site, le
 * salarié pour un chauffeur. Impossible de créer un chef de site sans site.
 *
 * Les modules sont pré-cochés selon le rôle et ajustables compte par compte ;
 * « Admin » (gérer les comptes) reste réservé au gérant du groupe.
 */
export function RoleScopeFields({
  idPrefix,
  companies,
  sites,
  drivers,
  defaultRole,
  defaultCompanyId,
  defaultSiteId,
  defaultModules,
  hideDriver,
}: {
  idPrefix: string;
  companies: Option[];
  sites: Option[];
  drivers: Option[];
  defaultRole: AppRole;
  defaultCompanyId?: string | null;
  defaultSiteId?: string | null;
  /** Modules déjà activés (compte existant) ; sinon les défauts du rôle. */
  defaultModules?: AppModule[] | null;
  hideDriver?: boolean;
}) {
  const [role, setRole] = useState<AppRole>(defaultRole);
  const [modules, setModules] = useState<AppModule[]>(defaultModules ?? ROLE_DEFAULT_MODULES[defaultRole]);
  const roles: AppRole[] = hideDriver
    ? ["gerant_groupe", "gerant_societe", "chef_site"]
    : ["gerant_groupe", "gerant_societe", "chef_site", "chauffeur"];

  function changeRole(next: AppRole) {
    setRole(next);
    // Nouveau rôle → on repart des modules par défaut de ce rôle.
    setModules(ROLE_DEFAULT_MODULES[next]);
  }

  function toggleModule(m: AppModule, checked: boolean) {
    setModules((current) => (checked ? ALL_MODULES.filter((x) => x === m || current.includes(x)) : current.filter((x) => x !== m)));
  }

  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-role`}>Rôle</label>
        <select id={`${idPrefix}-role`} name="role" value={role} onChange={(e) => changeRole(e.target.value as AppRole)}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>

      {role === "gerant_societe" ? (
        <div className="field">
          <label htmlFor={`${idPrefix}-company`}>Sa société</label>
          <select id={`${idPrefix}-company`} name="company_id" defaultValue={defaultCompanyId ?? ""} required>
            <option value="">Choisir…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {role === "chef_site" ? (
        <div className="field">
          <label htmlFor={`${idPrefix}-site`}>Son site</label>
          <select id={`${idPrefix}-site`} name="site_id" defaultValue={defaultSiteId ?? ""} required>
            <option value="">Choisir…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {role === "chauffeur" ? (
        <div className="field">
          <label htmlFor={`${idPrefix}-employee`}>Le salarié correspondant</label>
          <select id={`${idPrefix}-employee`} name="employee_id" defaultValue="" required>
            <option value="">Choisir…</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {role !== "chauffeur" ? (
        <fieldset className="field full" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend>Modules</legend>
          <div className="muted-note" style={{ marginBottom: 6 }}>
            Pré-rempli selon le rôle, ajuste si besoin.
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
            {ALL_MODULES.map((m) => {
              const adminLocked = m === "admin" && role !== "gerant_groupe";
              const checked = modules.includes(m) && !adminLocked;
              return (
                <label
                  key={m}
                  htmlFor={`${idPrefix}-mod-${m}`}
                  title={MODULE_HELP[m]}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, opacity: adminLocked ? 0.5 : 1, cursor: adminLocked ? "not-allowed" : "pointer" }}
                >
                  <input
                    id={`${idPrefix}-mod-${m}`}
                    type="checkbox"
                    name="modules"
                    value={m}
                    checked={checked}
                    disabled={adminLocked}
                    onChange={(e) => toggleModule(m, e.target.checked)}
                  />
                  {MODULE_LABELS[m]}
                  {adminLocked ? <small className="muted-note"> (gérant du groupe)</small> : null}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </>
  );
}
