/** Parties de la page RH › Masse salariale (découpée au tour 121 de l'audit 360°, chantier 12). */
import { PhoneTable } from "@/components/ui/phone-table";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import type { getRhPayroll } from "@/lib/services/team/rh-payroll";
import { Card, CardTitle, Input, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { eur } from "@/components/finance/payroll-tracking-view";
import { cn } from "@/components/ui/cn";
import { fmtPayrollHours, type YearCompareRow } from "@/lib/finance";
import type { payrollPeriod } from "@/lib/web/payroll-period";

type Masse = Awaited<ReturnType<typeof getRhPayroll>>;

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

/** Périodes rapides et choix de deux dates. */
export function ChoixPeriode({
  est,
  period,
  presets,
}: { est: string } & Pick<ReturnType<typeof payrollPeriod>, "period" | "presets">) {
  const base = `/rh/masse-salariale?e=${est}`;
  return (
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
        <input type="hidden" name="e" value={est} />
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
  );
}

/** Les quatre chiffres du haut : réel, part des ventes, paie déclarée ou prévu, projection. */
export function Essentiel({ data }: { data: Masse }) {
  return (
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
  );
}

/** Chaque indicateur face à la même période de l'an dernier. */
export function CompareAnDernier({ data }: { data: Masse }) {
  return (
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
          La période commence aujourd&apos;hui : la comparaison démarre demain, avec une première journée terminée.
        </p>
      )}
      {data.running && data.compared && (
        <p className="mt-2 text-xs text-muted">
          Période en cours : journées terminées, jusqu&apos;au {frDate(data.compared.to)}, face aux mêmes jours de
          semaine de l&apos;an dernier
          {data.canBooked ? ". Paie déclarée : période entière" : ""}.
        </p>
      )}
      {!data.canBooked && <p className="mt-2 text-xs text-muted">Paie déclarée : non visible avec votre rôle.</p>}
      {!data.current.canSales && <p className="mt-2 text-xs text-muted">Ventes non visibles avec votre rôle.</p>}
    </Card>
  );
}

/** Paie déclarée face à l'estimation d'ALTAIR. */
export function BulletinsEtEstimation({ data }: { data: Masse }) {
  return (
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
                {data.bookedN?.value ? eur(data.bookedN.value) : <span className="text-muted">Donnée manquante</span>}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted">Estimation ALTAIR (heures réelles chargées)</dt>
              <dd className="num font-semibold">{eur(data.current.actualLoaded.value)}</dd>
            </div>
            {data.gap && (
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3" data-booked-gap>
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
  );
}
