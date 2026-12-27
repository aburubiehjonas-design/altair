import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { PayrollTrackingError } from "@/lib/services/team/payroll-tracking";
import { getRhPayroll } from "@/lib/services/team/rh-payroll";
import { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { Alert, Card, CardTitle, EmptyState, Input, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { PayrollTrackingView, eur } from "@/components/finance/payroll-tracking-view";
import { LateSalesAlert, LateStartsAlert } from "@/components/finance/late-sales";
import { PayrollSettings } from "@/components/finance/payroll-settings";
import { cn } from "@/components/ui/cn";
import { fmtPayrollHours, type YearCompareRow } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { payrollPeriod } from "@/lib/web/payroll-period";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment, rhPayrollVisible } from "../rh-shell";

export const metadata: Metadata = { title: "RH · Masse salariale" };

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const pctTxt = (v: string) => `${v.replace(/\.?0+$/, "").replace(".", ",")} %`;
const signed = (v: string, txt: string) =>
  v.startsWith("-") ? txt.replace(/^-/, "−") : v === "0" || /^0(\.0+)?$/.test(v) ? txt : `+${txt}`;

function cell(unit: YearCompareRow["unit"], v: string | null) {
  if (v === null) return <span className="text-muted">Donnée manquante</span>;
  if (unit === "EUR") return eur(v);
  if (unit === "EUR_per_hour") return `${eur(v)}/h`;
  if (unit === "minutes") return fmtPayrollHours(Number(v));
  return pctTxt(v);
}

function deltaCell(r: YearCompareRow) {
  if (r.delta === null) return <span className="text-muted">—</span>;
  const up = !r.delta.startsWith("-") && !/^0(\.0+)?$/.test(r.delta);
  const down = r.delta.startsWith("-");
  const bad = (up && r.higherIsWorse) || (down && !r.higherIsWorse);
  const good = (down && r.higherIsWorse) || (up && !r.higherIsWorse);
  const main =
    r.unit === "percent"
      ? signed(r.delta, `${r.delta.replace(/\.?0+$/, "").replace(".", ",")} pt`)
      : r.deltaPct !== null
        ? signed(r.deltaPct, pctTxt(r.deltaPct))
        : r.unit === "minutes"
          ? signed(r.delta, fmtPayrollHours(Math.abs(Number(r.delta))))
          : signed(r.delta, eur(r.delta));
  return <span className={cn("font-semibold", bad && "text-ko-bright", good && "text-success")}>{main}</span>;
}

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
  const base = `/rh/masse-salariale?e=${est.id}`;

  return (
    <RhShell {...shell}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3 print:hidden">
        <nav aria-label="Périodes rapides" className="flex flex-wrap gap-2 text-xs">
          {presets.map((x) => (
            <Link
              key={x.key}
              href={`${base}&p=${x.key}`}
              aria-current={x.from === period.from && x.to === period.to ? "true" : undefined}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 font-semibold",
                x.from === period.from && x.to === period.to
                  ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                  : "border-border hover:border-accent",
              )}
            >
              {x.label}
            </Link>
          ))}
        </nav>
        <form
          method="get"
          action="/rh/masse-salariale"
          className="flex flex-wrap items-end gap-2"
          aria-label="Choisir la période"
        >
          <input type="hidden" name="e" value={est.id} />
          <div>
            <label htmlFor="rms-du" className="mb-1 block text-xs text-muted">
              Du
            </label>
            <Input id="rms-du" name="from" type="date" defaultValue={period.from} className="h-9 text-meta" />
          </div>
          <h2 className="sr-only">Chiffres de la période</h2>
          <div>
            <label htmlFor="rms-au" className="mb-1 block text-xs text-muted">
              Au
            </label>
            <Input id="rms-au" name="to" type="date" defaultValue={period.to} className="h-9 text-meta" />
          </div>
          <SubmitOnChange />
          <button
            data-soc-fallback
            type="submit"
            className="h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
          >
            Afficher
          </button>
        </form>
      </div>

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
          <section
            aria-label="L'essentiel"
            className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4"
            data-section="rh-payroll-key"
          >
            <FigureCard
              compact
              figure={data.current.actualLoaded}
              previous={data.running ? undefined : data.previous.actualLoaded}
              lowerIsBetter
              emphasis
            />
            <FigureCard
              compact
              figure={data.current.ratioActual}
              previous={data.running ? undefined : data.previous.ratioActual}
              lowerIsBetter
            />
            {data.bookedN && data.bookedN1 ? (
              <FigureCard compact figure={data.bookedN} previous={data.bookedN1} lowerIsBetter />
            ) : (
              <FigureCard compact figure={data.current.plannedLoaded} />
            )}
            <FigureCard compact figure={data.current.projection} />
          </section>

          <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Card
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Comparé à l'an dernier (défilement horizontal)"
              data-section="rh-payroll-n1"
            >
              <CardTitle
                hint={
                  data.comparedPrevious
                    ? `${frDate(data.comparedPrevious.from)} → ${frDate(data.comparedPrevious.to)}`
                    : undefined
                }
              >
                Comparé à l&apos;an dernier
              </CardTitle>
              {data.compared ? (
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Indicateur</th>
                      <th className="text-right">Cette année</th>
                      <th className="text-right">L&apos;an dernier</th>
                      <th className="text-right">Évolution</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.comparison
                      .filter((x) => x.key !== "booked" || data.canBooked)
                      .map((x) => (
                        <tr key={x.key} data-compare={x.key}>
                          <td>{x.label}</td>
                          <td className="num text-right">{cell(x.unit, x.current)}</td>
                          <td className="num text-right">{cell(x.unit, x.previous)}</td>
                          <td className="num text-right">{deltaCell(x)}</td>
                        </tr>
                      ))}
                  </tbody>
                </PhoneTable>
              ) : (
                <p className="text-sm text-muted">
                  La période commence aujourd&apos;hui : la comparaison démarre demain, avec une première journée
                  terminée.
                </p>
              )}
              {data.running && data.compared && (
                <p className="mt-2 text-xs text-muted">
                  Période en cours : journées terminées, jusqu&apos;au {frDate(data.compared.to)}, face aux mêmes jours
                  de semaine de l&apos;an dernier
                  {data.canBooked ? ". Paie déclarée : période entière" : ""}.
                </p>
              )}
              {!data.canBooked && (
                <p className="mt-2 text-xs text-muted">Paie déclarée : non visible avec votre rôle.</p>
              )}
              {!data.current.canSales && (
                <p className="mt-2 text-xs text-muted">Ventes non visibles avec votre rôle.</p>
              )}
            </Card>

            <Card data-section="rh-payroll-booked">
              <CardTitle hint="Les bulletins font foi.">Bulletins et estimation</CardTitle>
              {!data.canBooked ? (
                <p className="text-sm text-muted">Non visible avec votre rôle.</p>
              ) : (
                <>
                  <dl className="space-y-3 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted">Paie déclarée (bulletins)</dt>
                      <dd className="num font-semibold">
                        {data.bookedN?.value ? (
                          eur(data.bookedN.value)
                        ) : (
                          <span className="text-muted">Donnée manquante</span>
                        )}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted">Estimation ALTAIR (heures réelles chargées)</dt>
                      <dd className="num font-semibold">{eur(data.current.actualLoaded.value)}</dd>
                    </div>
                    {data.gap && (
                      <div
                        className="flex items-baseline justify-between gap-3 border-t border-border pt-3"
                        data-booked-gap
                      >
                        <dt className="text-muted">Écart bulletins − estimation</dt>
                        <dd className="num font-semibold">
                          {signed(data.gap.amount, eur(data.gap.amount))}
                          {data.gap.pct !== null && (
                            <span className="ml-1 text-xs font-normal text-muted">
                              ({signed(data.gap.pct, pctTxt(data.gap.pct))})
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <p className="mt-3 text-xs text-muted">
                    {data.bookedN?.value
                      ? data.gap
                        ? "Écart habituel : congés payés, absences, primes, mutuelle."
                        : "Écart affiché à la fin de la période."
                      : "Ajoutez le bulletin du mois en charge « salaires et cotisations »."}
                  </p>
                </>
              )}
            </Card>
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
