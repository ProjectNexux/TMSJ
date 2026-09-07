import { Briefcase, Coffee, Hourglass, Truck } from "lucide-react";
import { switchActivity } from "@/app/chauffeur/actions";
import { getDriverRseStatus } from "@/lib/rse";
import { ACTIVITY_LABELS, RULES, type ActivityKind } from "@/lib/driving-time";
import type { DriverIdentity } from "@/lib/driver";
import { ActivityMeters, LiveSince } from "./live-since";

const ORDER: ActivityKind[] = ["conduite", "travail", "disponibilite", "repos"];

/**
 * Barre d'activité du chauffeur : ce qu'il fait en ce moment, depuis quand,
 * ce qu'il lui reste avant la pause et sur la journée. Quatre boutons, un
 * seul actif. Le début et la fin de tournée basculent automatiquement.
 */
export async function ActivityBar({ driver }: { driver: DriverIdentity }) {
  const st = await getDriverRseStatus(driver.workspace, driver.employee_id);
  const rules = RULES[st.profile];
  // Ce que la règle plafonne : l'activité (VUL) ou la conduite seule (PL).
  const todayMetric = rules.daily_metric === "conduite" ? st.today_conduite_min : st.today_activite_min;
  const weekMetric = rules.daily_metric === "conduite" ? st.week_conduite_min : st.week_activite_min;
  const current = st.current_kind;
  const breakDue = current !== null && current !== "repos" && current !== "disponibilite" && st.minutes_before_break === 0;
  const dayDone = st.minutes_left_today === 0;
  // L'activité en cours entame-t-elle le plafond ? Conduite toujours ; travail
  // seulement en VUL (Code du travail : conduite + travail).
  const countsNow = current === "conduite" || (current === "travail" && rules.daily_metric === "travail");

  return (
    <section className={`activity-bar ${breakDue || dayDone ? "alert" : ""}`} aria-label="Mon activité">
      <div className="activity-now">
        <div>
          <small>En ce moment</small>
          <strong>{current ? ACTIVITY_LABELS[current] : "Hors service"}</strong>
        </div>
        <LiveSince since={st.current_since} />
      </div>

      <div className="activity-buttons">
        {ORDER.map((kind) => {
          const Icon = kind === "conduite" ? Truck : kind === "travail" ? Briefcase : kind === "disponibilite" ? Hourglass : Coffee;
          return (
            <form action={switchActivity} key={kind}>
              <input type="hidden" name="kind" value={kind} />
              <button type="submit" className={`activity-button ${kind} ${current === kind ? "active" : ""}`} aria-pressed={current === kind}>
                <Icon size={18} aria-hidden="true" />
                <span>{ACTIVITY_LABELS[kind]}</span>
              </button>
            </form>
          );
        })}
      </div>

      {/* Compteurs vivants : décomptent côté client, resynchronisés chaque minute. */}
      <ActivityMeters
        snap={{
          current,
          minutes_before_break: st.minutes_before_break,
          minutes_left_today: st.minutes_left_today,
          today_metric: todayMetric,
          week_metric: weekMetric,
          counts_now: countsNow,
          break_min: rules.break_min,
          weekly_max_min: rules.weekly_max_min,
        }}
      />

      {st.today_violations.length > 0 ? (
        <ul className="activity-warnings">
          {st.today_violations.map((v) => (
            <li key={`${v.rule}-${v.reference_date}`} className={v.severity}>
              {v.detail}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
