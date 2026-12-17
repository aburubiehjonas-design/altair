import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-repairs";
import { Money, formatEUR } from "@/lib/finance";
import { D } from "@/lib/finance/decimal";
import { FigureCard, MissingFigureCard } from "@/components/finance/figure";
import { Alert, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Coûts de maintenance" };
const MONTHS = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];
const eur = (v: string) => formatEUR(Money.of(v));
const cell = (b: { count: number; totalHt: string }) => (b.count ? eur(b.totalHt) : "—");

export default async function MaintenanceCostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("maintenance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const thisYear = Number(todayParis().slice(0, 4));
  const asked = typeof sp.y === "string" && /^\d{4}$/.test(sp.y) ? Number(sp.y) : thisYear;
  const year = asked >= thisYear - 10 && asked <= thisYear ? asked : thisYear;
  const r = est ? await maintenanceCostReport(s.ctx, est.id, year) : null;
  const years = Array.from({ length: 6 }, (_, i) => thisYear - i);
  const max = r
    ? r.report.months.reduce((m, b) => (new D(b.totalHt).gt(m) ? new D(b.totalHt) : m), new D(0))
    : new D(0);
  const committed = r
    ? r.committed.reduce((sum, q) => sum.plus(new D(q.amountHt ?? q.amountTtc ?? "0")), new D(0))
    : new D(0);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Maintenance"
        title="Coûts de réparation et d'entretien"
        description="Ce que vos pannes, réparations et entretiens vous coûtent, par mois, par année, par équipement et par réparateur. Montants HT, factures rattachées en priorité."
        actions={
          <form method="get" action="/maintenance/couts" className="flex flex-wrap items-end gap-2">
            {scope.establishments.length > 1 && (
              <label className="text-meta font-medium text-fg/90">
                Établissement
                <select
                  name="e"
                  defaultValue={est?.id}
                  className="mt-1.5 block h-10 rounded-btn border border-border px-3 text-sm text-fg shadow-xs"
                >
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-meta font-medium text-fg/90">
              Année
              <select
                name="y"
                defaultValue={String(year)}
                className="mt-1.5 block h-10 rounded-btn border border-border px-3 text-sm text-fg shadow-xs"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <SubmitOnChange />
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Afficher
            </button>
          </form>
        }
      />
      {!est || !r ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard
              figure={r.totalFigure}
              emphasis
              previous={r.prevFigure}
              lowerIsBetter
              previousLabel={`${year - 1}`}
            />
            {year === thisYear ? (
              <FigureCard figure={r.monthFigure} />
            ) : (
              <FigureCard
                figure={{
                  ...r.totalFigure,
                  key: "maintenance_cost_prev_full",
                  label: `Toute l'année ${year - 1}`,
                  value: r.prevFull.total.count ? r.prevFull.total.totalHt : null,
                  status: r.prevFull.total.count ? "real_unvalidated" : "missing",
                  reliability: r.prevFull.total.count ? "medium" : "none",
                  period: { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
                  warnings: [],
                }}
              />
            )}
            <article
              className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
              data-committed
            >
              <h3 className="text-meta font-medium leading-snug text-muted">Devis validés, facture pas encore reçue</h3>
              <p className="num mt-2 text-h1 font-bold leading-none tracking-[-0.035em] text-fg">
                {r.committed.length ? formatEUR(Money.of(committed.toFixed(2))) : "—"}
              </p>
              <p className="mt-3 text-xs leading-snug text-muted">
                {r.committed.length
                  ? `${pluriel(r.committed.length, "réparation engagée")}, comptée(s) à l'arrivée de la facture.`
                  : "Aucune réparation engagée en attente de facture."}
              </p>
            </article>
            {r.finance ? (
              r.finance.sharePct !== null ? (
                <article
                  className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
                  data-share
                >
                  <h3 className="text-meta font-medium leading-snug text-muted">Part du chiffre d&apos;affaires HT</h3>
                  <p className="num mt-2 text-h1 font-bold leading-none tracking-[-0.035em] text-fg">
                    {r.finance.sharePct.replace(".", ",")} %
                  </p>
                  <p className="mt-3 text-xs leading-snug text-muted">
                    {r.report.total.count ? eur(r.report.total.totalHt) : "0 €"} sur {eur(r.finance.revenueHt!)} de CA
                    HT ({r.from.split("-").reverse().join("/")} → {r.to.split("-").reverse().join("/")}).
                  </p>
                </article>
              ) : (
                <MissingFigureCard
                  label="Part du chiffre d'affaires HT"
                  reason="Chiffre d'affaires de la période non importé."
                  href="/ventes"
                />
              )
            ) : null}
          </div>

          {r.finance && r.finance.gapHt && (
            <Alert
              tone="warning"
              title={`${eur(r.finance.gapHt)} HT de réparations et d'entretien ne figurent pas encore dans les charges du résultat.`}
            >
              Le résultat compte {r.finance.chargesMaintenanceHt ? eur(r.finance.chargesMaintenanceHt) : "0 €"} en «
              Nettoyage et maintenance » sur la période. Les factures lues dans Pennylane y entreront avec la
              comptabilité ; une facture déposée ici n&apos;est pas une charge comptable.{" "}
              <Link href={`/finance/resultat?e=${est.id}`} className="text-accent hover:underline">
                Voir le résultat
              </Link>
            </Alert>
          )}

          <Card className="min-w-0" data-months>
            <CardTitle hint={`HT · ${year - 1} pour comparer`}>Par mois</CardTitle>
            <div
              className="mb-4 flex h-40 items-end gap-1 bg-[linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-[length:100%_33.4%]"
              aria-hidden
            >
              {r.report.months.map((b, i) => (
                <div key={i} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                  <div
                    className="rounded-t bg-accent/80"
                    style={{
                      height: max.gt(0)
                        ? `${new D(b.totalHt).div(max).times(100).toDecimalPlaces(0).toString()}%`
                        : "0%",
                    }}
                    title={`${MONTHS[i]} : ${cell(b)}`}
                  />
                  <span className="mt-1 truncate text-center text-xs text-muted max-sm:shrink-0 max-sm:rotate-180 max-sm:self-center max-sm:[writing-mode:vertical-rl]">
                    {MONTHS[i]}
                  </span>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className={tableClass + " max-sm:!table"}>
                <thead>
                  <tr>
                    <th>Mois</th>
                    <th className="!text-right">{year}</th>
                    <th className="!text-right">Nb</th>
                    <th className="!text-right">{year - 1}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.report.months.map((b, i) => (
                    <tr key={i}>
                      <td>{MONTHS[i]}</td>
                      <td className="num text-right">{cell(b)}</td>
                      <td className="num text-right">{b.count || "—"}</td>
                      <td className="num text-right text-muted">{cell(r.prevFull.months[i]!)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td>Année</td>
                    <td className="num text-right" data-year-total>
                      {cell(r.report.total)}
                    </td>
                    <td className="num text-right">{r.report.total.count || "—"}</td>
                    <td className="num text-right text-muted">{cell(r.prevFull.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {r.report.total.ttcOnlyCount > 0 && (
              <p className="mt-3 text-xs text-warning">
                {pluriel(r.report.total.ttcOnlyCount, "facture")} sans montant HT ({eur(r.report.total.ttcOnly)} TTC) ne
                sont pas dans ces totaux HT.
              </p>
            )}
          </Card>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card className="min-w-0" data-repairers>
              <CardTitle hint="HT, année choisie">Par réparateur</CardTitle>
              {!r.report.byRepairer.length ? (
                <p className="text-sm text-muted">Aucune dépense sur l&apos;année.</p>
              ) : (
                <table className={tableClass + " max-sm:!table"}>
                  <thead>
                    <tr>
                      <th>Réparateur</th>
                      <th className="!text-right">Interventions</th>
                      <th className="!text-right">Total HT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.report.byRepairer.map((x) => (
                      <tr key={x.name}>
                        <td>{x.name}</td>
                        <td className="num text-right">{x.bucket.count}</td>
                        <td className="num text-right">{cell(x.bucket)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card className="min-w-0" data-kinds>
              <CardTitle hint="HT, année choisie">Par type</CardTitle>
              <table className={tableClass + " max-sm:!table"}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th className="!text-right">Nb</th>
                    <th className="!text-right">Total HT</th>
                  </tr>
                </thead>
                <tbody>
                  {r.report.byKind.map((k) => (
                    <tr key={k.kind}>
                      <td>{k.label}</td>
                      <td className="num text-right">{k.bucket.count || "—"}</td>
                      <td className="num text-right">{cell(k.bucket)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="min-w-0" data-equipment>
            <CardTitle hint="HT par mois, année choisie">Par équipement</CardTitle>
            {!r.report.byEquipment.length ? (
              <p className="text-sm text-muted">Aucune dépense sur l&apos;année.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Équipement</th>
                      {MONTHS.map((m) => (
                        <th key={m} className="!text-right">
                          {m}
                        </th>
                      ))}
                      <th className="!text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.report.byEquipment.map((e) => (
                      <tr key={e.id}>
                        <td className="whitespace-nowrap">
                          <Link href={`/maintenance/equipements/${e.id}`} className="hover:text-accent">
                            {e.name}
                          </Link>
                        </td>
                        {e.months.map((v, i) => (
                          <td key={i} className="num text-right text-xs">
                            {new D(v).isZero() ? "—" : eur(v)}
                          </td>
                        ))}
                        <td className="num text-right font-semibold">{cell(e.bucket)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {r.committed.length > 0 && (
            <Card className="min-w-0">
              <CardTitle>Réparations engagées (devis validé, facture attendue)</CardTitle>
              <ul className="divide-y divide-border text-sm">
                {r.committed.map((q) => (
                  <li key={q.issueId} className="py-3">
                    <Link href={`/maintenance/pannes/${q.issueId}`} className="hover:text-accent">
                      <span className="font-medium">{q.equipmentName}</span> · {q.title} · {q.repairer} ·{" "}
                      <span className="num">{q.amountHt ? `${eur(q.amountHt)} HT` : `${eur(q.amountTtc!)} TTC`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="text-xs leading-relaxed text-muted">
            Calcul : factures de réparation et d&apos;entretien rattachées (Pennylane, PDF déposé ou saisie), à leur
            date de facture ; plus les interventions chiffrées dont la panne n&apos;a pas de facture. Une facture
            détachée n&apos;est plus comptée. Estimation de gestion : Pennylane reste la comptabilité officielle.
          </p>
        </div>
      )}
    </>
  );
}
