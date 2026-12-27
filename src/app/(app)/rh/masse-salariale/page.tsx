import { DansLeVolet } from "@/components/ui/dans-le-volet";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { PayrollTrackingError } from "@/lib/services/team/payroll-tracking";
import { getRhPayroll } from "@/lib/services/team/rh-payroll";
import { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { PayrollTrackingView } from "@/components/finance/payroll-tracking-view";
import { LateSalesAlert, LateStartsAlert } from "@/components/finance/late-sales";
import { PayrollSettings } from "@/components/finance/payroll-settings";
import { todayParis } from "@/lib/web/scope";
import { payrollPeriod } from "@/lib/web/payroll-period";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment, rhPayrollVisible } from "../rh-shell";
import { BulletinsEtEstimation, ChoixPeriode, CompareAnDernier, Essentiel } from "./parties";

export const metadata: Metadata = { title: "RH · Masse salariale" };

/**
 * RH › Masse salariale (v0.386, lot C demandé le 13/12/2026 : « pense comme un patron qui regarde les chiffres ») :
 * prévu (planning), réel (heures validées ou pointées), paie déclarée (bulletins) quand elle existe, % des ventes,
 * par poste, par équipe et par semaine, comparé à la même période de l'an dernier. Le coefficient de charges patronales
 * se règle ici aussi (la Finance peut être masquée). Estimation de gestion : ALTAIR ne fait pas la paie.
 */
export default async function RhPayrollPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const shell = {
    ctx: s.ctx,
    est,
    ests: scope.establishments,
    active: "masse" as const,
    title: "Masse salariale",
    description: "Coût de l'équipe, prévu et réel, en % des ventes.",
  };
  if (!rhPayrollVisible(s.ctx)) {
    return (
      <RhShell {...shell}>
        <Alert tone="info" title="Réservé à la direction, aux RH et au comptable" />
      </RhShell>
    );
  }
  const today = todayParis();
  const { period, presets } = payrollPeriod(sp, today);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const canBonus = hasPermission(s.ctx, "team.sensitive");
  const [versions, r, bonuses, people] = await Promise.all([
    getPayrollParameters(s.ctx, est.id),
    getRhPayroll(s.ctx, est.id, period, today).catch((e: unknown) => {
      if (e instanceof PayrollTrackingError) return e.message;
      throw e;
    }),
    // Lecture en échec : « Donnée manquante », jamais « aucune prime » (TEC-008).
    canBonus
      ? listPayrollBonuses(s.ctx, est.id, period).catch((e: unknown) => {
          console.error("[rh masse salariale] primes illisibles", e);
          return null;
        })
      : Promise.resolve([]),
    canBonus ? listEmployees(s.ctx, [est.id]) : Promise.resolve([]),
  ]);
  const data = typeof r === "string" ? null : r;
  // C19-197 : des ventes pas encore reçues font passer le chiffre d'affaires pour une baisse sur un an (déjà dit en Finance).
  const arrivals =
    data?.current.canSales && data.compared && hasPermission(s.ctx, "finance.view")
      ? await salesArrivals(s.ctx, [est.id], data.compared, today)
      : null;
  // C19-298 : ouvert en cours de période l'an dernier, le CA et la part des salaires ne se comparent pas.
  const starts =
    data?.current.canSales && hasPermission(s.ctx, "sales.view")
      ? await salesStarts(s.ctx, [est.id], data.comparedPrevious)
      : [];
  const hasCoef = versions.some((v) => v.effectiveFrom <= today && v.employerChargePct !== null);

  return (
    <RhShell {...shell}>
      <ChoixPeriode est={est.id} period={period} presets={presets} />

      {typeof r === "string" && <Alert tone="warning" title={r} />}
      {data && (
        <>
          {arrivals && (
            <LateSalesAlert
              {...arrivals}
              fromBooks={false}
              names={new Map([[est.id, est.name]])}
              effect="la comparaison des ventes avec l'an dernier est faussée"
              holesEffect="la comparaison des ventes avec l'an dernier est faussée"
            />
          )}
          <LateStartsAlert starts={starts} label="l'an dernier" names={new Map([[est.id, est.name]])} />
          <Essentiel data={data} />

          <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <CompareAnDernier data={data} />
            <BulletinsEtEstimation data={data} />
          </div>

          <details className="group mt-8" data-section="rh-payroll-detail">
            <summary className="cursor-pointer list-none text-body font-semibold">
              <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span>Détail : par jour,
              poste, équipe, semaine
            </summary>
            <DansLeVolet>
              <div className="mt-3">
                <PayrollTrackingView t={data.current} est={est.id} period={period} today={today} resultLink={false} />
              </div>
            </DansLeVolet>
          </details>
        </>
      )}

      {/* Ouvert d'office tant que le coefficient manque : sans lui, rien n'est chargé. */}
      <details className="group mt-6" id="coefficient" data-section="rh-payroll-settings" open={!hasCoef || undefined}>
        <summary className="cursor-pointer list-none text-body font-semibold">
          <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span>Charges patronales et
          primes
        </summary>
        <div className="mt-3">
          <PayrollSettings
            est={est}
            versions={versions}
            bonuses={bonuses}
            people={people}
            canEdit={canEdit}
            canBonus={canBonus}
            period={period}
            today={today}
          />
        </div>
      </details>
    </RhShell>
  );
}
