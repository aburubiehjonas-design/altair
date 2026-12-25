import { FirstFigures } from "@/components/finance/first-figures";
import { pourquoiManque } from "@/lib/help/manques";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { evolutionText } from "@/lib/finance/compare";
import { linesPurchasesGap, missingCosts } from "@/lib/finance/purchases-check";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  Money,
  PROFIT_COMPARE_MODES,
  chargesWithoutSales,
  comparisonPeriod,
  explainProfit,
  PROFIT_DISCLAIMER,
  PROFIT_GRANULARITIES,
  fmtRate,
  formatDeducted,
  formatEUR,
  isProfitCompareMode,
  isProfitGranularity,
  profitDelta,
  type Figure,
  type ProfitLine,
  allMissing,
} from "@/lib/finance";
import { contextSummary, weatherLabel } from "@/lib/context/parsers";
import { readContext } from "@/lib/services/steering/context-data";
import { ProfitError, getDishProfits, getProfitBreakdown, type ProfitBreakdown } from "@/lib/services/finance/profit";
import { Alert, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { resetTaxSettingsAction, saveTaxSettingsAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Ensuite } from "@/components/ui/ensuite";

export const metadata: Metadata = { title: "Bénéfice avant et après impôt" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const eur = (f: Figure) =>
  f.value === null ? (
    <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
      Donnée manquante
    </span>
  ) : (
    formatEUR(Money.of(f.value))
  );
const signed = (f: Figure) => {
  if (f.value === null)
    return (
      <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
        Donnée manquante
      </span>
    );
  const m = Money.of(f.value);
  return <span className={m.isNegative() ? "text-danger" : ""}>{formatEUR(m)}</span>;
};
/** Montant retranché : « −x » ; un montant négatif (avoir, impôt en moins sur une perte) s'affiche « +x ». */
const charge = (f: Figure) => {
  if (f.value === null)
    return (
      <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
        Donnée manquante
      </span>
    );
  return formatDeducted(Money.of(f.value));
};

function Delta({ cur, prev, incomplete }: { cur: Figure; prev: Figure | undefined; incomplete?: boolean }) {
  if (!prev) return null;
  const d = profitDelta(cur, prev);
  if (!d) return <span className="text-xs text-muted">—</span>;
  const m = Money.of(d.amount);
  const tone = m.isZero() ? "text-muted" : m.isNegative() ? "text-danger" : incomplete ? "text-muted" : "text-success";
  return (
    <span className={`text-xs ${tone}`}>
      {m.isNegative() ? "" : "+"}
      {formatEUR(m)}
      {/* C-06 (audit 21/12) : même écriture que Mon argent (« × 4,1 » au-delà de +200 %), rien sur une base en perte. */}
      {d.pct !== null &&
        prev.value !== null &&
        !Money.of(prev.value).isNegative() &&
        !Money.of(prev.value).isZero() && <> ({evolutionText(d.pct)})</>}
    </span>
  );
}

/** Appelée comme une fonction (pas un composant) : PhoneTable lit ainsi les cellules et leur met le titre de colonne. */
function lineCells({ line, prev, incomplete }: { line: ProfitLine; prev?: ProfitLine; incomplete?: boolean }) {
  return (
    <>
      <td className="num text-right">
        {eur(line.revenueHt)}
        {prev && (
          <span className="block">
            <Delta cur={line.revenueHt} prev={prev.revenueHt} />
          </span>
        )}
      </td>
      <td className="num text-right text-muted">{charge(line.costOfGoods)}</td>
      <td className="num text-right text-muted">{charge(line.payroll)}</td>
      <td className="num text-right text-muted">{charge(line.otherCharges)}</td>
      <td className="num text-right">{signed(line.profitBeforeTax)}</td>
      <td className="num text-right text-muted">{charge(line.tax)}</td>
      <td className="num text-right font-semibold">
        {signed(line.profitAfterTax)}
        {prev && (
          <span className="block font-normal">
            <Delta cur={line.profitAfterTax} prev={prev.profitAfterTax} incomplete={incomplete} />
          </span>
        )}
      </td>
      <td className="num text-right text-muted">
        {line.netMargin.value === null ? "—" : `${line.netMargin.value.replace(".", ",")} %`}
      </td>
    </>
  );
}

const money = (v: string | null) =>
  v === null ? <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span> : formatEUR(Money.of(v));
const moneySigned = (v: string | null) =>
  v === null ? (
    <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span>
  ) : (
    <span className={Money.of(v).isNegative() ? "text-danger" : ""}>{formatEUR(Money.of(v))}</span>
  );
const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** Tablette en portrait : colonnes resserrées, la dernière (marge nette, avoirs en attente) sortait de l'écran (audit 23/12). */
const TABLET_TIGHT = "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5";

const HEAD = (first: string, compare: boolean) => (
  <thead>
    <tr>
      <th>{first}</th>
      <th className="text-right">CA HT</th>
      <th className="text-right">Marchandises</th>
      <th className="text-right">Masse salariale</th>
      <th className="text-right">Autres charges</th>
      <th className="text-right">Avant impôt</th>
      <th className="text-right">Impôt estimé</th>
      <th className="text-right">
        Après impôt{compare && <span className="block normal-case tracking-normal">(écart vs comparaison)</span>}
      </th>
      <th className="text-right">Marge nette</th>
    </tr>
  </thead>
);

export default async function ProfitPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { closedDays: true });
  const granularity = isProfitGranularity(one(sp.maille))
    ? (one(sp.maille) as "hour" | "day" | "week" | "month")
    : "day";
  const compare = isProfitCompareMode(one(sp.cmp))
    ? (one(sp.cmp) as (typeof PROFIT_COMPARE_MODES)[number]["code"])
    : "same_weekday";
  const hourDate = one(sp.jour) ?? null;
  const canSales = hasPermission(s.ctx, "sales.view");

  let data: ProfitBreakdown | null = null;
  let error: string | null = null;
  if (!canSales)
    error = "Le bénéfice se calcule à partir des ventes : il faut aussi le droit « Ventes » pour l'afficher.";
  else if (!scope.error) {
    try {
      data = await getProfitBreakdown(s.ctx, scope.establishmentIds, scope.period, { granularity, compare, hourDate });
    } catch (e) {
      if (e instanceof ProfitError) error = e.message;
      else throw e;
    }
  }

  // Cartes (demande du porteur 14/12) : deux lignes par carte, l'an dernier et l'année d'avant, avec l'évolution en couleur.
  const yearMode = compare === "same_weekday" ? "same_weekday" : "same_date";
  const sideCall = async (p: { from: string; to: string }) => {
    try {
      return await getProfitBreakdown(s.ctx, scope.establishmentIds, p, { granularity: "month", compare: yearMode });
    } catch (e) {
      if (e instanceof ProfitError) return null;
      throw e;
    }
  };
  // Test de charge 20 restaurants (v0.468) : les deux années de comparaison se calculent en même temps.
  const p1 = data ? comparisonPeriod(data.period, yearMode) : null;
  // FIN-16 : météo de Paris-Montsouris et hôtels de Paris : seulement pour des restaurants d'Île-de-France.
  const IDF = ["75", "77", "78", "91", "92", "93", "94", "95"];
  const inParisArea = scope.establishments
    .filter((e) => scope.establishmentIds.includes(e.id))
    .every((e) => !e.postalCode || IDF.includes(e.postalCode.trim().slice(0, 2)));
  // Audit vitesse 360° (lot 6) : les plats et le contexte (météo, hôtels) sont lus en même temps que ces deux années.
  const [y1, y2, dishes, context, arrivals] = await Promise.all([
    data ? (compare === yearMode ? data : sideCall(data.period)) : null,
    p1 ? sideCall(p1) : null,
    data ? getDishProfits(s.ctx, scope.establishmentIds, data.period, data.total.line) : null,
    data && inParisArea
      ? readContext(s.ctx, [
          data.period,
          ...(data.comparePeriod ? [data.comparePeriod] : []),
          ...data.rows.flatMap((r) => (r.compare ? [r.compare.period] : [])),
        ])
      : null,
    data ? salesArrivals(s.ctx, scope.establishmentIds, data.period, todayParis()) : { late: [], holes: [] },
  ]);
  const yearOf = (p: { from: string; to: string } | null | undefined) =>
    !p
      ? undefined
      : p.from.slice(0, 4) === p.to.slice(0, 4)
        ? p.from.slice(0, 4)
        : `${p.from.slice(0, 4)}-${p.to.slice(2, 4)}`;
  const n1 = y1?.total.compare?.line,
    n2 = y2?.total.compare?.line;
  const n1Label = yearOf(y1?.comparePeriod),
    n2Label = yearOf(y2?.comparePeriod);

  const explained = data
    ? explainProfit({
        total: data.total.line,
        compare:
          data.total.compare && data.comparePeriod
            ? {
                line: data.total.compare.line,
                label: PROFIT_COMPARE_MODES.find((m) => m.code === compare)!.label.toLowerCase(),
              }
            : null,
        rows: data.hourly ? [] : data.rows,
        dishes,
      })
    : [];
  const q = (over: Record<string, string>) =>
    `/finance/benefice?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity, cmp: compare, ...(hourDate ? { jour: hourDate } : {}), ...over })}`;
  const cmpLabel = PROFIT_COMPARE_MODES.find((m) => m.code === compare)!;
  const t = data?.total;
  const idle = data ? chargesWithoutSales(data.rows, data.total.line, granularity) : null;
  const empty =
    !!data && !data.hourly && allMissing([data.total.line, n1, n2].flatMap((l) => (l ? Object.values(l) : [])));
  // C-02 (audit 21/12) : achats bien plus bas que sur la période comparée = factures pas encore arrivées.
  const gap = t ? linesPurchasesGap(t.line, t.compare?.line) : null;
  const incomplete = !!gap || (!!t && missingCosts(t.line, t.compare?.line).length > 0);

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Bénéfice avant et après impôt"
        description="Estimation de gestion. La comptabilité officielle reste Pennylane."
        actions={
          <ScopeFilter
            closedDays
            action="/finance/benefice"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={{ maille: granularity, ...(hourDate ? { jour: hourDate } : {}) }}
            compare={{ name: "cmp", value: compare, options: PROFIT_COMPARE_MODES }}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <nav className="mb-4 flex flex-wrap items-center gap-4" aria-label="Maille">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Maille">
          {PROFIT_GRANULARITIES.map((g) => (
            <Link
              key={g.code}
              href={q({ maille: g.code })}
              role="tab"
              aria-selected={g.code === granularity}
              className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 ${g.code === granularity ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
            >
              {g.label}
            </Link>
          ))}
        </div>
        {granularity === "hour" && (
          <form method="get" action="/finance/benefice" className="flex items-end gap-2" aria-label="Choisir le jour">
            {Object.entries({
              e: scope.selection,
              from: scope.period.from,
              to: scope.period.to,
              maille: "hour",
              cmp: compare,
            }).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <div>
              <Label htmlFor="b-jour">Jour détaillé</Label>
              <Input
                id="b-jour"
                type="date"
                name="jour"
                min={scope.period.from}
                max={scope.period.to}
                defaultValue={data?.hourly?.date ?? scope.period.to}
                className="h-9 text-meta"
              />
            </div>
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Voir
            </button>
          </form>
        )}
      </nav>

      {error && <Alert tone="warning" title={error} />}

      {data && t && (
        <>
          <LateSalesAlert
            {...arrivals}
            fromBooks={data.revenueFromBooks}
            names={
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              )
            }
          />
          <UninvoicedAlert warnings={t.line.profitBeforeTax.warnings} />
          {empty ? (
            <FirstFigures />
          ) : (
            <>
              <div
                className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4"
                data-section="profit-cards"
              >
                <h2 className="sr-only">Chiffres clés</h2>

                <FigureCard
                  compact
                  figure={t.line.revenueHt}
                  previous={n1?.revenueHt}
                  previousLabel={n1Label}
                  previous2={n2?.revenueHt}
                  previous2Label={n2Label}
                />
                <FigureCard
                  compact
                  figure={t.line.profitBeforeTax}
                  incomplete={incomplete}
                  previous={n1?.profitBeforeTax}
                  previousLabel={n1Label}
                  previous2={n2?.profitBeforeTax}
                  previous2Label={n2Label}
                />
                <FigureCard
                  compact
                  figure={t.line.tax}
                  incomplete={incomplete}
                  previous={n1?.tax}
                  previousLabel={n1Label}
                  previous2={n2?.tax}
                  previous2Label={n2Label}
                  lowerIsBetter
                />
                <FigureCard
                  compact
                  figure={t.line.profitAfterTax}
                  incomplete={incomplete}
                  previous={n1?.profitAfterTax}
                  previousLabel={n1Label}
                  previous2={n2?.profitAfterTax}
                  previous2Label={n2Label}
                  emphasis
                />
              </div>

              {gap && (
                <div className="mt-6" data-purchases-gap>
                  <Alert tone="warning" title="Achats sans doute incomplets : le bénéfice est trop beau">
                    Marchandises à {gap.currentPct.replace(".", ",")} % du CA, contre {gap.usualPct.replace(".", ",")} %
                    sur la période comparée. Des factures d&apos;achat ne sont pas encore arrivées. Avec la part
                    habituelle, il manquerait environ {formatEUR(Money.of(gap.missingHt))} HT (estimation).
                  </Alert>
                </div>
              )}
              {explained.length > 0 && (
                <Card className="mt-6" data-section="profit-explained">
                  <CardTitle>En bref</CardTitle>
                  <ul className="space-y-1.5 text-sm">
                    {explained.slice(0, 4).map((x) => (
                      <li key={x.text} data-tone={x.tone} className="flex gap-2">
                        <span
                          aria-hidden
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${x.tone === "good" ? "bg-success" : x.tone === "bad" ? "bg-danger" : x.tone === "warning" ? "bg-warning" : "bg-muted"}`}
                        />
                        <span>{x.text}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              <Ensuite>
                {data.hourly ? (
                  <Card className="mt-6" data-section="profit-hourly">
                    <CardTitle hint="Les ventes suivent l'heure des tickets et les salaires suivent la présence de l'équipe. Le coût des produits suit les ventes de l'heure. Les autres charges sont réparties sur les heures ouvertes.">
                      Heure par heure, {frDate(data.hourly.date)}
                      {data.hourly.compareDate && (
                        <span className="font-normal text-muted"> · comparé au {frDate(data.hourly.compareDate)}</span>
                      )}
                    </CardTitle>
                    {[...new Set(data.hourly.current.warnings)].map((w) => (
                      <p key={w} className="mb-1 text-xs text-warning">
                        {w}
                      </p>
                    ))}
                    {data.hourly.current.available && (
                      <div className="overflow-x-auto">
                        <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
                          {HEAD("Heure", !!data.hourly.previous)}
                          <tbody>
                            {data.hourly.current.rows.map((r) => {
                              const prev = data!.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line;
                              return (
                                <tr key={r.hour} data-hour={r.hour}>
                                  <td className="whitespace-nowrap">{r.label}</td>
                                  {lineCells({ incomplete, line: r.line, prev: prev })}
                                </tr>
                              );
                            })}
                            {data.hourly.current.untimedRow && (
                              <tr data-hour="untimed">
                                <td className="whitespace-nowrap">Ventes sans heure</td>
                                {lineCells({
                                  line: data.hourly.current.untimedRow,
                                  prev: data.hourly.previous?.untimedRow ?? undefined,
                                })}
                              </tr>
                            )}
                            <tr className="font-semibold">
                              <td>Journée complète</td>
                              {lineCells({
                                incomplete,
                                line: data.rows[0]!.line,
                                prev: data.rows[0]!.compare?.line,
                              })}
                            </tr>
                          </tbody>
                        </PhoneTable>
                      </div>
                    )}
                  </Card>
                ) : (
                  <Card className="mt-6" data-section="profit-table">
                    <CardTitle hint={cmpLabel.hint || undefined}>
                      {PROFIT_GRANULARITIES.find((g) => g.code === granularity)!.label} par{" "}
                      {granularity === "day" ? "jour" : granularity === "week" ? "semaine" : "mois"}
                      {data.comparePeriod && (
                        <span className="font-normal text-muted"> · comparé&nbsp;: {cmpLabel.label.toLowerCase()}</span>
                      )}
                    </CardTitle>
                    <PhoneFold label="Voir le tableau détaillé">
                      <div className="overflow-x-auto">
                        <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
                          {HEAD(
                            granularity === "day" ? "Jour" : granularity === "week" ? "Semaine" : "Mois",
                            !!data.comparePeriod,
                          )}
                          <tbody>
                            {data.rows.map((r) => (
                              <tr key={r.key} data-bucket={r.key}>
                                <td className="whitespace-nowrap">
                                  {granularity === "day" ? (
                                    <Link
                                      className="hover:text-accent hover:underline"
                                      href={q({ maille: "hour", jour: r.key })}
                                      title="Voir heure par heure"
                                    >
                                      {r.label}
                                    </Link>
                                  ) : (
                                    r.label
                                  )}
                                  {granularity === "day" && weatherLabel(context?.weather.get(r.key)) && (
                                    <span className="block text-xs text-muted" data-weather>
                                      {weatherLabel(context?.weather.get(r.key))}
                                    </span>
                                  )}
                                  {r.compare && (
                                    <span className="block text-xs text-muted">
                                      vs {frDate(r.compare.period.from)}
                                      {r.compare.period.to !== r.compare.period.from
                                        ? ` → ${frDate(r.compare.period.to)}`
                                        : ""}
                                      {granularity === "day" &&
                                      weatherLabel(context?.weather.get(r.compare.period.from))
                                        ? ` (${weatherLabel(context?.weather.get(r.compare.period.from))})`
                                        : ""}
                                    </span>
                                  )}
                                </td>
                                {lineCells({ incomplete, line: r.line, prev: r.compare?.line })}
                              </tr>
                            ))}
                            <tr className="font-semibold">
                              <td>{t.label}</td>
                              {lineCells({ incomplete, line: t.line, prev: t.compare?.line })}
                            </tr>
                          </tbody>
                        </PhoneTable>
                      </div>
                      <MotsDuTableau
                        mots={{
                          Marchandises: "Ce que coûtent les produits consommés ou achetés sur la période.",
                          "Masse salariale": "Ce que coûte votre équipe, avec les cotisations payées par l'entreprise.",
                          "Autres charges":
                            "Le loyer, l'énergie, les assurances et les autres frais, comptés jour par jour.",
                          "Avant impôt": "Ce qu'il reste des ventes une fois tous ces coûts retirés.",
                          "Impôt estimé":
                            "L'impôt sur les bénéfices, calculé avec votre taux. Aucun impôt quand il n'y a pas de bénéfice.",
                          "Marge nette": "Sur 100 € vendus hors taxes, ce qu'il vous reste après impôt.",
                        }}
                      />
                    </PhoneFold>
                    {idle && (
                      <p className="mt-3 text-xs text-muted" data-idle-charges>
                        {idle}
                      </p>
                    )}
                  </Card>
                )}

                {dishes && (
                  <Card className="mt-6" data-section="profit-dishes">
                    <CardTitle hint="Pour chaque plat vendu : le prix de ses ingrédients d'après vos dernières factures, puis sa part des salaires, des autres charges et de l'impôt estimé. Un plat qui se vend beaucoup porte une plus grande part. C'est une répartition de gestion, pas une règle comptable.">
                      Ce que rapporte chaque plat vendu
                      {data.period.from === data.period.to
                        ? `, ${frDate(data.period.from)}`
                        : `, du ${frDate(data.period.from)} au ${frDate(data.period.to)}`}
                    </CardTitle>
                    {!dishes.hasSales ? (
                      <p className="text-sm text-muted">
                        Aucune vente détaillée par produit sur la période : importez les ventes au format détaillé (ou
                        reliez la caisse) pour voir la marge de chaque plat.
                      </p>
                    ) : (
                      <>
                        <p className="mb-2 text-xs text-muted">
                          Charges réparties :{" "}
                          {dishes.overheadRatePct === null
                            ? "Donnée manquante"
                            : `${dishes.overheadRatePct.replace(".", ",")} % du CA HT`}{" "}
                          (masse salariale + autres charges) · impôt estimé :{" "}
                          {dishes.taxRatePct === null
                            ? "Donnée manquante"
                            : `${dishes.taxRatePct.replace(".", ",")} % du bénéfice`}
                          {dishes.revenueCoveragePct !== null && (
                            <> · plats chiffrés : {dishes.revenueCoveragePct.replace(".", ",")} % du CA HT</>
                          )}
                        </p>
                        <div className="overflow-x-auto">
                          <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
                            <thead>
                              <tr>
                                <th>Plat</th>
                                <th className="text-right">Vendus</th>
                                <th className="text-right">Prix moyen HT</th>
                                <th className="text-right">CA HT</th>
                                <th className="text-right">Coût matière</th>
                                <th className="text-right">Marge matière</th>
                                <th className="text-right">Part des charges</th>
                                <th className="text-right">Avant impôt</th>
                                <th className="text-right">Après impôt</th>
                                <th className="text-right">Après impôt par plat</th>
                              </tr>
                            </thead>
                            <tbody>
                              {dishes.rows.map((r) => (
                                <tr key={r.key} data-dish={r.key}>
                                  <td>
                                    {r.label}
                                    <span className="block text-xs text-muted">{r.group}</span>
                                  </td>
                                  <td className="num text-right">{qty(r.quantity)}</td>
                                  <td className="num text-right text-muted">{money(r.unitPrice)}</td>
                                  <td className="num text-right">{money(r.revenueHt)}</td>
                                  <td className="num text-right text-muted">{money(r.materialCost)}</td>
                                  <td className="num text-right">{moneySigned(r.margin)}</td>
                                  <td className="num text-right text-muted">{money(r.overhead)}</td>
                                  <td className="num text-right">{moneySigned(r.profitBeforeTax)}</td>
                                  <td className="num text-right font-semibold">{moneySigned(r.profitAfterTax)}</td>
                                  <td className="num text-right font-semibold">{moneySigned(r.unitProfitAfterTax)}</td>
                                </tr>
                              ))}
                              <tr className="font-semibold">
                                <td className="whitespace-nowrap">Total des plats</td>
                                <td />
                                <td />
                                <td className="num text-right">{money(dishes.totals.revenueHt)}</td>
                                <td className="num text-right">{money(dishes.totals.materialCost)}</td>
                                <td className="num text-right">{moneySigned(dishes.totals.margin)}</td>
                                <td />
                                <td className="num text-right">{moneySigned(dishes.totals.profitBeforeTax)}</td>
                                <td className="num text-right">{moneySigned(dishes.totals.profitAfterTax)}</td>
                                <td />
                              </tr>
                            </tbody>
                          </PhoneTable>
                        </div>
                        <MotsDuTableau
                          mots={{
                            "Coût matière": "Le prix des ingrédients des plats vendus, d'après vos fiches techniques.",
                            "Marge matière": "Les ventes du plat moins ses ingrédients.",
                            "Part des charges":
                              "La part des salaires et des autres charges que ce plat doit payer, selon son poids dans les ventes.",
                            "Avant impôt":
                              "Ce que le plat laisse une fois les ingrédients et sa part des charges payés.",
                          }}
                        />
                        {dishes.uncosted && (
                          <p className="mt-2 text-xs text-muted" data-dishes-uncosted>
                            {pluriel(dishes.uncosted.count, "plat")} sans coût matière connu :{" "}
                            {money(dishes.uncosted.revenueHt)} de CA HT dans le total, mais ni dans la marge ni dans le
                            bénéfice.
                          </p>
                        )}
                        {dishes.materialGap?.diff != null && (
                          <p className="mt-2 text-xs" data-material-gap>
                            Coût matière d&apos;après les fiches : {formatEUR(Money.of(dishes.materialGap.theoretical))}{" "}
                            · marchandises réellement consommées ou achetées :{" "}
                            {formatEUR(Money.of(dishes.materialGap.actual!))} · écart{" "}
                            {formatEUR(Money.of(dishes.materialGap.diff))}.
                            <span className="text-muted">
                              {" "}
                              Un écart positif vient des pertes, offerts, portions plus généreuses, boissons et produits
                              vendus sans fiche, ou d&apos;achats stockés.
                            </span>
                          </p>
                        )}
                        {dishes.notAnalysed.length > 0 && (
                          <p className="mt-1 text-xs text-warning">
                            {pluriel(dishes.notAnalysed.length, "produit vendu")} sans fiche technique reliée :{" "}
                            {dishes.notAnalysed
                              .slice(0, 8)
                              .map((x) => x.label)
                              .join(", ")}
                            {dishes.notAnalysed.length > 8 ? "…" : ""} (
                            <Link className="text-accent hover:underline" href="/menus/correspondances">
                              associer les produits à leurs fiches
                            </Link>
                            ).
                          </p>
                        )}
                      </>
                    )}
                  </Card>
                )}

                {context && (
                  <Card className="mt-6" data-section="profit-context">
                    <CardTitle hint="Données publiques gratuites, lues automatiquement une fois par jour : météo de Paris-Montsouris (Météo-France, Licence Ouverte) et taux d'occupation des hôtels à Paris (INSEE). Pour comprendre une bonne ou une mauvaise période, pas pour la calculer.">
                      Contexte à Paris : météo et hôtels
                    </CardTitle>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {[
                        { title: "Période affichée", p: data.period },
                        ...(data.comparePeriod ? [{ title: "Période comparée", p: data.comparePeriod }] : []),
                      ].map(({ title, p }) => {
                        const c = contextSummary(context.weather, context.hotels, p);
                        return (
                          <div key={title} className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm">
                            <p className="mb-1 text-xs text-muted">
                              {title} ({frDate(p.from)}
                              {p.to !== p.from ? ` → ${frDate(p.to)}` : ""})
                            </p>
                            <p>
                              Température maximale moyenne :{" "}
                              {c.avgMaxTemp === null ? (
                                <span className="text-xs text-muted">Donnée manquante</span>
                              ) : (
                                `${c.avgMaxTemp.replace(".", ",")} °C`
                              )}
                            </p>
                            <p>
                              Jours de pluie (1 mm ou plus) :{" "}
                              {c.rainyDays === null ? (
                                <span className="text-xs text-muted">Donnée manquante</span>
                              ) : (
                                `${c.rainyDays} sur ${c.knownDays}`
                              )}
                            </p>
                            <p>
                              Occupation des hôtels à Paris :{" "}
                              {c.months
                                .map(
                                  (m) =>
                                    `${m.month.slice(5, 7)}/${m.month.slice(0, 4)} ${m.occupancyPct === null ? "Donnée manquante" : `${m.occupancyPct.replace(/\.?0+$/, "").replace(".", ",")} %`}`,
                                )
                                .join(" · ")}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                    {context.sources.length === 0 ? (
                      <p className="mt-2 text-xs text-muted">
                        Première lecture des données publiques en attente (elle se fait automatiquement chaque matin).
                      </p>
                    ) : (
                      context.sources
                        .filter((x) => x.lastError)
                        .map((x) => (
                          <p key={x.source} className="mt-2 text-xs text-warning">
                            {x.source === "insee" ? "INSEE" : "Météo-France"} : dernière lecture en échec ({x.lastError}
                            ). Nouvel essai automatique.
                          </p>
                        ))
                    )}
                    <p className="mt-2 text-xs text-muted">
                      L&apos;INSEE publie l&apos;occupation hôtelière avec environ deux mois de décalage : le mois en
                      cours reste « Donnée manquante ».
                    </p>
                  </Card>
                )}

                <Card className="mt-6" data-section="profit-tax">
                  <CardTitle hint="L'impôt sur les sociétés se calcule sur l'année. ALTAIR estime votre bénéfice annuel, applique le taux réduit puis le taux normal, et répartit le résultat sur chaque période. C'est une estimation, pas l'impôt déclaré.">
                    Impôt sur les sociétés estimé
                  </CardTitle>
                  <div className="space-y-4">
                    {data.taxes.map((x) => (
                      <div
                        key={x.companyId}
                        data-company={x.companyId}
                        className="rounded-xl border border-border bg-surface-2/60 p-4"
                      >
                        <p className="text-sm font-medium">{x.companyName}</p>
                        <p className="text-xs text-muted">
                          Taux effectif {fmtRate(x.current.ratePct)}
                          {x.current.basis && (
                            <>
                              {" "}
                              (exercice en cours, du {x.current.basis.from.split("-").reverse().join("/")} au{" "}
                              {x.current.basis.to.split("-").reverse().join("/")})
                            </>
                          )}{" "}
                          · bénéfice annualisé{" "}
                          {x.current.annualisedProfit === null
                            ? "Donnée manquante"
                            : formatEUR(Money.of(x.current.annualisedProfit))}{" "}
                          · IS annuel estimé{" "}
                          {x.current.annualTax === null ? "Donnée manquante" : formatEUR(Money.of(x.current.annualTax))}
                          {x.current.partial && x.current.covered && (
                            <span className="block text-warning">
                              Exercice partiel : ALTAIR n&apos;a des ventes que{" "}
                              {x.current.basis && x.current.covered.to < x.current.basis.to ? "du" : "depuis le"}{" "}
                              {x.current.covered.from.split("-").reverse().join("/")}
                              {x.current.basis && x.current.covered.to < x.current.basis.to
                                ? ` au ${x.current.covered.to.split("-").reverse().join("/")}`
                                : ""}
                              , seuls ces jours sont ramenés à une année. Taux fragile, à confirmer par
                              l&apos;expert-comptable.
                            </span>
                          )}
                          {x.previous && data!.total.compare?.line.profitBeforeTax.value != null && (
                            <> · comparaison : taux {fmtRate(x.previous.ratePct)}</>
                          )}
                        </p>
                        <p className="text-xs">
                          {x.current.settings.reducedRateEligible
                            ? `${x.current.settings.reducedRatePct.replace(".", ",")} % jusqu'à ${formatEUR(Money.of(x.current.settings.reducedThreshold))} de bénéfice annuel, puis ${x.current.settings.normalRatePct.replace(".", ",")} %`
                            : `${x.current.settings.normalRatePct.replace(".", ",")} % (pas de taux réduit)`}
                          {x.current.settings.isDefault ? (
                            <span className="text-warning">
                              {" "}
                              · valeurs par défaut, à confirmer par l&apos;expert-comptable
                            </span>
                          ) : x.current.settings.sourceNote ? (
                            <span className="text-muted"> · {x.current.settings.sourceNote}</span>
                          ) : null}
                        </p>
                        {x.canEdit && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-accent">
                              Modifier les paramètres de l&apos;impôt
                            </summary>
                            <ActionForm
                              action={saveTaxSettingsAction}
                              hidden={{
                                companyId: x.companyId,
                                [CHAMPS_LUS]: champsLus({
                                  reducedRateEligible: x.current.settings.reducedRateEligible ? "on" : "",
                                  reducedRatePct: x.current.settings.reducedRatePct.replace(".", ","),
                                  reducedThreshold: x.current.settings.reducedThreshold.replace(".", ","),
                                  normalRatePct: x.current.settings.normalRatePct.replace(".", ","),
                                  sourceNote: x.current.settings.isDefault ? "" : x.current.settings.sourceNote,
                                }),
                              }}
                              submit="Enregistrer"
                              className="mt-2 space-y-3"
                            >
                              <label className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  name="reducedRateEligible"
                                  defaultChecked={x.current.settings.reducedRateEligible}
                                />{" "}
                                Éligible au taux réduit PME (CA &lt; 10 M€, capital libéré, détenu à 75 % au moins par
                                des personnes physiques)
                              </label>
                              <div className="grid gap-3 sm:grid-cols-3">
                                <div>
                                  <Label htmlFor={`t-r-${x.companyId}`} required>
                                    Taux réduit (%)
                                  </Label>
                                  <Input
                                    id={`t-r-${x.companyId}`}
                                    name="reducedRatePct"
                                    inputMode="decimal"
                                    required
                                    defaultValue={x.current.settings.reducedRatePct.replace(".", ",")}
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`t-p-${x.companyId}`} required>
                                    Plafond du taux réduit (€ de bénéfice par an)
                                  </Label>
                                  <Input
                                    id={`t-p-${x.companyId}`}
                                    name="reducedThreshold"
                                    inputMode="decimal"
                                    required
                                    defaultValue={x.current.settings.reducedThreshold.replace(".", ",")}
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`t-n-${x.companyId}`} required>
                                    Taux normal (%)
                                  </Label>
                                  <Input
                                    id={`t-n-${x.companyId}`}
                                    name="normalRatePct"
                                    inputMode="decimal"
                                    required
                                    defaultValue={x.current.settings.normalRatePct.replace(".", ",")}
                                  />
                                </div>
                              </div>
                              <div>
                                <Label htmlFor={`t-s-${x.companyId}`}>Origine</Label>
                                <Input
                                  id={`t-s-${x.companyId}`}
                                  name="sourceNote"
                                  maxLength={300}
                                  placeholder="ex. taux confirmés par le cabinet le 12/12/2026"
                                  defaultValue={
                                    x.current.settings.isDefault ? "" : (x.current.settings.sourceNote ?? "")
                                  }
                                />
                              </div>
                            </ActionForm>
                            {!x.current.settings.isDefault && (
                              <ActionForm
                                action={resetTaxSettingsAction}
                                hidden={{ companyId: x.companyId }}
                                submit="Revenir aux valeurs par défaut"
                                className="mt-2"
                                buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs"
                              />
                            )}
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>

                <section className="mt-6" aria-label="D'où viennent les chiffres">
                  <Alert tone="info" title="D'où viennent les chiffres">
                    <ul className="list-disc space-y-1 pl-4 text-xs">
                      <li>
                        Chiffre d&apos;affaires : ventes de la caisse importées (
                        <Link className="text-accent hover:underline" href="/ventes">
                          Ventes
                        </Link>
                        ). La caisse Cashpad n&apos;a pas d&apos;accès automatique vérifié pour l&apos;instant : dès
                        qu&apos;elle sera reliée, les ventes et leur heure arriveront seules, sans rien changer ici.
                      </li>
                      <li>
                        Coût des marchandises : inventaires validés si deux encadrent la période, sinon factures
                        d&apos;achat (reprises de Pennylane une fois relié,{" "}
                        <Link className="text-accent hover:underline" href="/administration/connexions">
                          Connexions
                        </Link>
                        ).
                      </li>
                      <li>
                        Masse salariale : planning publié, pointages et contrats de l&apos;équipe × coefficient de
                        charges patronales (
                        <Link className="text-accent hover:underline" href="/finance/masse-salariale">
                          Masse salariale
                        </Link>
                        ).
                      </li>
                      <li>
                        Autres charges : loyer, énergie, assurances… proratisées au jour (
                        <Link
                          className="text-accent hover:underline"
                          href={`/finance/resultat?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                        >
                          détail dans Résultat estimé
                        </Link>
                        ).
                      </li>
                      <li>{PROFIT_DISCLAIMER}</li>
                    </ul>
                    {[...new Set(t.line.profitBeforeTax.warnings)]
                      .filter((w) => w !== PROFIT_DISCLAIMER && w !== findUninvoicedWarning([w]))
                      .slice(0, 6)
                      .map((w) => (
                        <p key={w} className="mt-1 text-xs text-warning">
                          {w}
                        </p>
                      ))}
                  </Alert>
                </section>
              </Ensuite>
            </>
          )}
        </>
      )}
    </>
  );
}
