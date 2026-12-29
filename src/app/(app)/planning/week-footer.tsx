import { Hint } from "@/components/ui/hint";
import { AlertTriangle } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { PlanningStatsDock } from "@/components/planning/stats-dock";
import { isoWeekNumber } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import type { PlanningView } from "./view-data";

/** Panneau des heures et coûts, puis alertes de la semaine. */
export function WeekFooter({ v }: { v: PlanningView }) {
  const { s, est, today, monday, monthTotals, monthLabel, w, canManage, base, clocked, strip, realStrip, hotels } = v;
  const monthName = (p: string) =>
    new Date(`${p.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("fr-FR", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  const pctFr = (x: string) => `${Number(x).toFixed(1).replace(".", ",")} %`;
  return (
    <>
      <PlanningStatsDock
        title={`Heures, coûts et productivité · semaine ${isoWeekNumber(monday)}`}
        weekNumber={isoWeekNumber(monday)}
        establishmentId={est.id}
        monday={monday}
        today={today}
        canManage={canManage}
        laborSeen={strip.laborSeen}
        budget={strip}
        real={realStrip}
        dayInputs={strip.dayInputs}
        detailHref={`${base}&semaine=${monday}&vue=heures`}
        objectives={{
          maxCostPct: strip.maxCostPct,
          minProductivity: strip.minProductivity,
          maxWeeklyHours: strip.maxWeeklyHours,
          maxWeeklyCost: strip.maxWeeklyCost,
          weekSales: strip.weekSalesInput,
          maxMonthlyHours: strip.maxMonthlyHours,
          maxMonthlyCost: strip.maxMonthlyCost,
        }}
        period={strip.objectivePeriod}
        month={
          monthTotals
            ? {
                label: monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1),
                budget: monthTotals[0].cell,
                real: monthTotals[1].cell,
              }
            : null
        }
        realNote={`Réel : ventes de la caisse${hasPermission(s.ctx, "sales.view") ? "" : " (non visibles pour votre rôle)"}, heures des shifts validés${clocked ? ", sinon pointées" : ""}.`}
      />

      {/* v0.764 : occupation des hôtels de Paris (INSEE, mensuelle, publiée environ deux mois après) : la saison, pas la semaine. */}
      {hotels && (
        <p className="mt-3 text-meta text-muted" data-hotel-occupancy>
          Hôtels de Paris : {pctFr(hotels.value)} de chambres occupées en {monthName(hotels.period)}
          {hotels.lastYear ? ` (${pctFr(hotels.lastYear)} un an plus tôt)` : ""}. Source INSEE, publié avec environ deux
          mois de retard.
        </p>
      )}

      {w.alerts.length > 0 && (
        <section id="alertes" className="mt-5 scroll-mt-24 rounded-tile border border-border bg-surface p-4">
          <h2 className="mb-2 text-lead font-semibold text-fg">Alertes de la semaine</h2>
          <AlertList v={v} />
        </section>
      )}
    </>
  );
}

type WeekAlert = PlanningView["w"]["alerts"][number];
/** Au-delà, les alertes se rangent par personne : la page d'une grande équipe défilait sur des dizaines d'écrans (tour 200). */
const ALERTES_A_PLAT = 25;

function AlertList({ v: { w } }: { v: PlanningView }) {
  const name = new Map(w.rows.map((r) => [r.employee.id, `${r.employee.firstName} ${r.employee.lastName}`]));
  if (w.alerts.length <= ALERTES_A_PLAT)
    return (
      <ul className="space-y-1 text-meta">
        {w.alerts.map((a, i) => (
          <AlertLine key={i} a={a} name={name.get(a.employeeId)} />
        ))}
      </ul>
    );
  const byPerson = new Map<string, WeekAlert[]>();
  for (const a of w.alerts) byPerson.set(a.employeeId, [...(byPerson.get(a.employeeId) ?? []), a]);
  return (
    <div className="divide-y divide-border text-meta" data-alerts-by-person>
      {[...byPerson].map(([id, list]) => (
        <details key={id}>
          <summary className="flex min-h-11 cursor-pointer items-center gap-2">
            <AlertIcon danger={list.some((a) => a.level === "danger")} />
            <span className="min-w-0 flex-1 font-medium">{name.get(id)}</span>
            <span className="shrink-0 text-muted">{pluriel(list.length, "alerte")}</span>
          </summary>
          <ul className="space-y-1 pb-3">
            {list.map((a, i) => (
              <AlertLine key={i} a={a} />
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

const AlertIcon = ({ danger }: { danger: boolean }) => (
  <AlertTriangle aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", danger ? "text-danger" : "text-warning")} />
);

function AlertLine({ a, name }: { a: WeekAlert; name?: string }) {
  return (
    <li className="flex items-start gap-2">
      <AlertIcon danger={a.level === "danger"} />
      <span>
        {name && <span className="font-medium">{name} : </span>}
        {a.message}
        {a.rule && <Hint rule={a.rule} className="ml-1.5" />}
      </span>
    </li>
  );
}
