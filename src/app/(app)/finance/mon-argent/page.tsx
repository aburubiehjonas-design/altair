import { FirstFigures } from "@/components/finance/first-figures";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { pennylaneAnswers } from "@/lib/services/finance/pennylane-commun";
import { Fragment, Suspense } from "react";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  Money,
  PROFIT_GRANULARITIES,
  chargesWithoutSales,
  evolutionText,
  formatEUR,
  isProfitGranularity,
  profitDelta,
  type Figure,
  type ProfitLine,
  allMissing,
} from "@/lib/finance";
import { moneyLinks, myMoney, type MoneyLinks, type MyMoney } from "@/lib/services/team/my-money";
import { todayParis } from "@/lib/web/scope";
import { totalLine } from "@/lib/services/finance/money-export";
import { EstablishmentComparison } from "./comparison";
import { missingCosts, missingCostsText, purchasesGap } from "@/lib/finance/purchases-check";
import { Alert, Card, CardTitle, Input, PageHeader, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { PhoneFold } from "@/components/ui/phone-fold";

export const metadata: Metadata = { title: "Mon argent" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const missing = <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span>;

/** Part du CA d'un montant (« 31,2 % »), rien si l'un manque. */
function share(amount: Figure, revenue: Figure) {
  if (amount.value === null || revenue.value === null) return null;
  const r = Money.of(revenue.value);
  if (r.isZero()) return null;
  return `${Money.of(amount.value).amount.div(r.amount).times(100).toDecimalPlaces(1).toFixed(1).replace(".", ",")} %`;
}

function Amount({
  f,
  revenue,
  strong = false,
  average = false,
}: {
  f: Figure;
  revenue?: Figure;
  strong?: boolean;
  average?: boolean;
}) {
  if (f.value === null) return missing;
  const m = Money.of(f.value);
  const s = revenue ? share(f, revenue) : null;
  return (
    <span
      className={strong ? `font-semibold ${m.isNegative() ? "text-danger" : ""}` : ""}
      data-average={average ? "" : undefined}
    >
      {formatEUR(m)}
      {average ? (
        <span className="block text-xs font-normal text-muted">moyenne</span>
      ) : (
        s && <span className="block text-xs font-normal text-muted">{s}</span>
      )}
    </span>
  );
}

/**
 * Audit Finance F-12 (v0.459) : une colonne dont toutes les lignes ont le même montant vient d'une charge du mois
 * répartie à parts égales (pas de planning ni d'inventaire pour ces jours) : on l'écrit « moyenne », sans faire croire au vrai jour.
 */
function flatColumn(lines: ProfitLine[], pick: (l: ProfitLine) => Figure): string | null {
  const v = lines.map((l) => pick(l).value).filter((x): x is string => x !== null && !Money.of(x).isZero());
  const count = new Map<string, number>();
  for (const x of v) count.set(x, (count.get(x) ?? 0) + 1);
  const [mode, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  // Le même montant sur au moins 3 lignes et 60 % du tableau : part d'une charge répartie, pas le vrai coût du jour.
  return mode && n >= 3 && n * 10 >= v.length * 6 ? mode : null;
}

function Delta({ cur, prev, incomplete }: { cur: Figure; prev: Figure | undefined; incomplete?: boolean }) {
  if (!prev) return null;
  const d = profitDelta(cur, prev);
  if (!d || d.pct === null) return null;
  const neg = d.amount.startsWith("-"),
    zero = Money.of(d.amount).isZero();
  return (
    <span
      className={`block text-xs font-normal ${zero ? "text-muted" : neg ? "text-danger" : incomplete ? "text-muted" : "text-success"}`}
    >
      {prev.value !== null && !Money.of(prev.value).isNegative() && !Money.of(prev.value).isZero()
        ? evolutionText(d.pct)
        : // Base négative (perte l'an dernier) : un pourcentage n'a pas de sens, on montre l'écart en euros.
          `${neg ? "" : "+"}${formatEUR(Money.of(d.amount))}`}
    </span>
  );
}

function Row({
  label,
  line,
  prev,
  losses,
  sub,
  avg,
  incomplete,
}: {
  label: React.ReactNode;
  line: ProfitLine;
  prev?: ProfitLine;
  losses: string | null | undefined;
  sub?: string;
  avg?: { payroll: string | null; cogs: string | null };
  /** Factures d'achat sans doute manquantes : pas de hausse en vert sur le bénéfice (C19-232). */
  incomplete?: boolean;
}) {
  return (
    <>
      <td className="whitespace-nowrap">
        {label}
        {sub && <span className="block text-xs text-muted">{sub}</span>}
      </td>
      <td className="num text-right">
        <Amount f={line.revenueHt} />
        <Delta cur={line.revenueHt} prev={prev?.revenueHt} />
      </td>
      <td className="num text-right">
        <Amount
          f={line.payroll}
          revenue={line.revenueHt}
          average={!!avg?.payroll && line.payroll.value === avg.payroll}
        />
      </td>
      <td className="num text-right">
        <Amount
          f={line.costOfGoods}
          revenue={line.revenueHt}
          average={!!avg?.cogs && line.costOfGoods.value === avg.cogs}
        />
      </td>
      {losses !== undefined && (
        <td className="num text-right text-muted">{losses === null ? "—" : formatEUR(Money.of(losses))}</td>
      )}
      <td className="num text-right">
        <Amount f={line.profitBeforeTax} revenue={line.revenueHt} strong />
        <Delta cur={line.profitBeforeTax} prev={prev?.profitBeforeTax} incomplete={incomplete} />
      </td>
    </>
  );
}

/**
 * Audit Finance F-21 (v0.459+) : bénéfice après impôt sur Mon argent = bénéfice de la carte − impôt estimé de la période
 * (même calcul que la page Bénéfice), pour que les deux cartes restent cohérentes au centime.
 */
function afterTaxCard(cur: MyMoney["years"][number], total: ProfitLine, prevTotal: ProfitLine | null) {
  const profit = cur.cards.find((c) => c.key === "profit")?.amount;
  const revenue = cur.cards.find((c) => c.key === "revenue")?.amount;
  if (!profit) return null;
  const value =
    profit.value !== null && total.tax.value !== null
      ? Money.of(profit.value).sub(Money.of(total.tax.value)).round().toFixed()
      : null;
  const fig: Figure = {
    ...total.profitAfterTax,
    key: "profit_after_tax",
    label: "Bénéfice après impôt",
    value,
    status: value === null ? "missing" : total.profitAfterTax.status,
    reliability: value === null ? "none" : total.profitAfterTax.reliability,
    // FIN-09 : la formule suit les réglages réels de la société (taux personnalisés, société non soumise à l'IS).
    formula: `Bénéfice avant impôt − ${total.tax.formula.charAt(0).toLowerCase()}${total.tax.formula.slice(1)}`,
  };
  const sh =
    value !== null && revenue?.value && !Money.of(revenue.value).isZero()
      ? {
          ...fig,
          key: "profit_after_tax_share",
          unit: "percent" as const,
          value: Money.of(value).amount.div(Money.of(revenue.value).amount).times(100).toDecimalPlaces(1).toFixed(1),
        }
      : null;
  return {
    cur: fig,
    share: sh,
    prev: prevTotal ? { ...prevTotal.profitAfterTax, label: "Bénéfice après impôt" } : null,
  };
}

/** « En bref » : au plus 4 phrases courtes, chiffres des cartes seulement (jamais inventés). */
function briefOf(
  cur: MyMoney["years"][number],
  prev: MyMoney["years"][number] | undefined,
  afterTax: Figure | null,
): string[] {
  const card = (y: MyMoney["years"][number] | undefined, k: string) => y?.cards.find((c) => c.key === k);
  const eur = (v: string) => formatEUR(Money.of(v));
  const out: string[] = [];
  const ca = card(cur, "revenue")?.amount,
    caPrev = card(prev, "revenue")?.amount;
  if (ca?.value) {
    const d = caPrev ? profitDelta(ca, caPrev) : null;
    out.push(
      `Vous avez vendu ${eur(ca.value)} HT${d?.pct && prev ? (Money.of(d.amount).isZero() ? `, autant qu'en ${prev.label}` : `, ${d.amount.startsWith("-") ? "moins" : "plus"} qu'en ${prev.label} (${evolutionText(d.pct)})`) : ""}.`,
    );
  }
  const pr = card(cur, "profit")?.amount;
  if (pr?.value)
    out.push(
      // FIN-10 : une perte s'écrit comme une perte.
      Money.of(pr.value).isNegative()
        ? `Perte de ${eur(Money.of(pr.value).negate().toFixed())} avant impôt.`
        : `Il vous reste ${eur(pr.value)} avant impôt${afterTax?.value ? `, ${eur(afterTax.value)} après impôt` : ""}.`,
    );
  const costs = ["payroll", "purchases"].map((k) => card(cur, k)).filter((c) => c?.share?.value);
  const top = costs.sort((a, b) => Number(b!.share!.value) - Number(a!.share!.value))[0];
  if (top)
    out.push(
      `Votre plus gros poste : ${top.amount.label.toLowerCase()}, ${top.share!.value!.replace(".", ",")} % du CA.`,
    );
  const food = card(cur, "food");
  if (food?.share?.value)
    out.push(`Coût nourriture : ${food.share.value.replace(".", ",")} % du ${food.shareBase ?? "CA"}.`);
  return out.slice(0, 4);
}

function lossesBetween(data: MyMoney, from: string, to: string): string | null {
  let sum: Money | null = null;
  for (const [d, v] of data.lossesByDay) if (d >= from && d <= to) sum = (sum ?? Money.zero()).add(Money.of(v));
  return sum ? sum.round().toFixed() : null;
}

export default async function MyMoneyPage({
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
  const hourDate = one(sp.jour) ?? null;
  const canSales = hasPermission(s.ctx, "sales.view");

  let data: MyMoney | null = null;
  const error = !canSales ? "Ces chiffres partent des ventes : il faut aussi le droit « Ventes »." : null;
  if (canSales && !scope.error)
    data = await myMoney(s.ctx, scope.establishmentIds, scope.period, { granularity, hourDate });
  const pennylaneOn = hasPermission(s.ctx, "bank.view") && (await pennylaneAnswers(s.ctx));
  const canAccounting = hasPermission(s.ctx, "accounting.view");
  const arrivals = data
    ? await salesArrivals(s.ctx, scope.establishmentIds, scope.period, todayParis())
    : { late: [], holes: [] };
  const links: MoneyLinks | null = data ? await moneyLinks(s.ctx, scope.establishmentIds, data, todayParis()) : null;

  const q = (over: Record<string, string>) =>
    `/finance/mon-argent?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity, ...(hourDate ? { jour: hourDate } : {}), ...over })}`;
  const [cur, y1, y2] = data?.years ?? [];
  const b = data?.breakdown;
  const withLosses = !!data?.canSeeLosses && granularity !== "hour";
  const avg =
    b && !b.hourly
      ? {
          payroll: flatColumn(
            b.rows.map((r) => r.line),
            (l) => l.payroll,
          ),
          cogs: flatColumn(
            b.rows.map((r) => r.line),
            (l) => l.costOfGoods,
          ),
        }
      : undefined;
  const idle = b ? chargesWithoutSales(b.rows, b.total.line, granularity) : null;
  const afterTax = cur && b ? afterTaxCard(cur, b.total.line, b.total.compare?.line ?? null) : null;
  // C19-237 : des coûts connus l'an dernier ne le sont pas encore : la hausse du bénéfice n'est pas une bonne nouvelle.
  const unknown = b ? missingCosts(b.total.line, b.total.compare?.line) : [];
  const brief = cur ? briefOf(cur, y1, afterTax?.cur ?? null) : [];
  if (brief.length && unknown.length) brief.push(missingCostsText(unknown));
  // C-02 (audit 21/12) : achats bien plus bas que d'habitude = factures sans doute pas encore arrivées.
  const amt = (y: typeof cur, k: string) => y?.cards.find((c) => c.key === k)?.amount.value ?? null;
  const gap =
    cur && y1
      ? purchasesGap(
          { purchasesHt: amt(cur, "purchases"), revenueHt: amt(cur, "revenue") },
          { purchasesHt: amt(y1, "purchases"), revenueHt: amt(y1, "revenue") },
        )
      : null;
  const incomplete = !!gap || unknown.length > 0;
  const empty =
    !!data &&
    !!b &&
    !b.hourly &&
    allMissing([
      ...data.years.flatMap((y) => y.cards.map((c) => c.amount)),
      ...Object.values(b.total.line),
      ...Object.values(b.total.compare?.line ?? {}),
    ]);
  const unit =
    granularity === "day" ? "Jour" : granularity === "week" ? "Semaine" : granularity === "month" ? "Mois" : "Heure";

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Mon argent"
        description={
          pennylaneOn && canAccounting
            ? "Estimation de gestion, au jour le jour. Les chiffres officiels de votre comptable sont dans « Chiffres du comptable » : l'écart se réduit quand le mois est clôturé."
            : "Estimation de gestion. Pennylane reste la comptabilité officielle."
        }
        actions={
          <ScopeFilter
            closedDays
            action="/finance/mon-argent"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={{ maille: granularity, ...(hourDate ? { jour: hourDate } : {}) }}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {error && <Alert tone="warning" title={error} />}
      {/* FIN-02 : sans fichier de caisse, le CA saisi par le comptable dans Pennylane reste visible (balance 706/707). */}
      {cur && !cur.cards.find((c) => c.key === "revenue")?.amount.value && pennylaneOn && (
        <div className="mb-4" data-section="revenue-from-accounting">
          <Alert tone="info" title="Aucune vente de caisse sur la période">
            Importez votre fichier de caisse pour le détail par jour et par heure.
            {canAccounting && (
              <>
                {" "}
                En attendant, le chiffre d&apos;affaires saisi par votre comptable dans Pennylane est dans{" "}
                <Link
                  href={`/finance/comptable?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                  className="font-semibold text-accent hover:underline"
                >
                  Chiffres du comptable
                </Link>
                .
              </>
            )}
          </Alert>
        </div>
      )}

      {cur && (
        <>
          <LateSalesAlert
            {...arrivals}
            fromBooks={cur.revenueFromBooks}
            names={
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              )
            }
          />
          <UninvoicedAlert warnings={b?.total.line.profitBeforeTax.warnings ?? []} />
          {gap && y1 && (
            <div className="mb-4" data-purchases-gap>
              <Alert tone="warning" title="Achats sans doute incomplets : le bénéfice est trop beau">
                Achats à {gap.currentPct.replace(".", ",")} % du CA, contre {gap.usualPct.replace(".", ",")} % en{" "}
                {y1.label} sur la même période. Des factures d&apos;achat ne sont pas encore arrivées. Avec la part
                habituelle, il manquerait environ {formatEUR(Money.of(gap.missingHt))} HT d&apos;achats (estimation).
              </Alert>
            </div>
          )}
          {!empty && brief.length > 0 && (
            <div
              className="mb-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm leading-relaxed"
              data-section="money-brief"
            >
              <p className="mb-1 text-meta font-semibold text-muted">En bref</p>
              {brief.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          )}
          {/* UX-30 (lot 4) : bénéfice et chiffre d'affaires en grand, les autres chiffres en cartes compactes dessous. Calculs inchangés. */}
          {empty && <FirstFigures />}
          {!empty && (
            <div data-section="money-cards">
              {(
                [
                  ["main", cur.cards.filter((c) => c.key === "profit" || c.key === "revenue")],
                  ["rest", cur.cards.filter((c) => c.key !== "profit" && c.key !== "revenue")],
                ] as const
              ).map(([part, cards]) => (
                <div
                  key={part}
                  className={
                    part === "main"
                      ? `mb-3 grid items-start gap-3 sm:mb-4 sm:gap-4 ${afterTax ? "sm:grid-cols-3" : "sm:grid-cols-2"}`
                      : "grid grid-cols-2 items-start gap-3 sm:gap-4 lg:grid-cols-4"
                  }
                  data-money-part={part}
                >
                  {part === "main" && <h2 className="sr-only">Chiffres clés</h2>}

                  {cards.map((c) => {
                    const p1 = y1?.cards.find((x) => x.key === c.key),
                      p2 = y2?.cards.find((x) => x.key === c.key);
                    return (
                      <Fragment key={c.key}>
                        <FigureCard
                          figure={c.amount}
                          share={c.share}
                          shareBase={c.shareBase}
                          emphasis={part === "main"}
                          lowerIsBetter={c.lowerIsBetter}
                          compact={part !== "main"}
                          incomplete={incomplete && c.key !== "revenue" && c.key !== "payroll"}
                          previous={p1?.amount}
                          previousLabel={y1?.label}
                          previous2={p2?.amount}
                          previous2Label={y2?.label}
                        />
                        {c.key === "profit" && afterTax && (
                          <FigureCard
                            figure={afterTax.cur}
                            share={afterTax.share}
                            emphasis
                            compact
                            incomplete={incomplete}
                            previous={afterTax.prev ?? undefined}
                            previousLabel={y1?.label}
                          />
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {data && !empty && scope.establishmentIds.length > 1 && (
        <Suspense
          fallback={
            <Card className="mt-6">
              <CardTitle>Par restaurant</CardTitle>
              <p className="text-sm text-muted">Calcul en cours…</p>
            </Card>
          }
        >
          <EstablishmentComparison
            ctx={s.ctx}
            establishments={scope.establishments.filter((e) => scope.establishmentIds.includes(e.id))}
            period={scope.period}
            previousLabel={y1?.label ?? "un an avant"}
          />
        </Suspense>
      )}

      {data && !empty && (
        <Card className="mt-6" data-section="money-table">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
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
              <form
                method="get"
                action="/finance/mon-argent"
                className="flex items-end gap-2"
                aria-label="Choisir le jour"
              >
                {Object.entries({
                  e: scope.selection,
                  from: scope.period.from,
                  to: scope.period.to,
                  maille: "hour",
                }).map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
                <div>
                  <label htmlFor="m-jour" className="sr-only">
                    Jour
                  </label>
                  <Input
                    id="m-jour"
                    type="date"
                    name="jour"
                    min={scope.period.from}
                    max={scope.period.to}
                    defaultValue={b?.hourly?.date ?? scope.period.to}
                    className="h-9 text-meta"
                  />
                </div>
                <button
                  type="submit"
                  className="h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Voir
                </button>
              </form>
            )}
          </div>
          {b && (
            <p className="mb-3 flex flex-wrap gap-2" data-section="money-export">
              {(
                [
                  ["xlsx", "Excel"],
                  ["pdf", "PDF"],
                ] as const
              ).map(([format, label]) => (
                <a
                  key={format}
                  href={q({ format }).replace("/finance/mon-argent?", "/finance/mon-argent/export?")}
                  className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
                >
                  Télécharger en {label}
                </a>
              ))}
            </p>
          )}
          {data.breakdownError && <Alert tone="warning" title={data.breakdownError} />}
          {b && (
            // Téléphone (audit Finance F-20) : une ligne par jour, CA et bénéfice ; le détail en touchant.
            <PhoneFold label="Voir le détail ligne par ligne">
              <div className="sm:hidden">
                <p className="flex justify-between gap-3 border-b border-border pb-1.5 text-xs font-medium text-muted">
                  <span>{unit}</span>
                  <span className="ml-auto">CA HT</span>
                  <span className="w-30 text-right">Bénéfice avant impôt</span>
                </p>
                <ul className="divide-y divide-border sm:hidden" data-section="money-list">
                  {(b.hourly
                    ? [
                        ...b.hourly.current.rows.map((r) => ({
                          key: `h${r.hour}`,
                          label: r.label as React.ReactNode,
                          line: r.line,
                          prev: b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line,
                          losses: undefined as string | null | undefined,
                        })),
                        {
                          key: "jour",
                          label: "Journée" as React.ReactNode,
                          line: b.rows[0]!.line,
                          prev: b.rows[0]!.compare?.line,
                          losses: undefined,
                        },
                      ]
                    : [
                        ...b.rows.map((r) => ({
                          key: r.key,
                          label: r.label as React.ReactNode,
                          line: r.line,
                          prev: r.compare?.line,
                          losses: withLosses ? lossesBetween(data!, r.period.from, r.period.to) : undefined,
                        })),
                        {
                          key: "total",
                          label: "Total" as React.ReactNode,
                          line: totalLine(b.total.line, cur),
                          prev: b.total.compare?.line,
                          losses: withLosses ? lossesBetween(data, b.period.from, b.period.to) : undefined,
                        },
                      ]
                  ).map((r) => (
                    <li key={r.key} data-bucket-phone={r.key}>
                      <details className="group py-2.5">
                        <summary
                          className={`flex cursor-pointer list-none flex-wrap items-start justify-between gap-2 text-sm ${r.key === "total" || r.key === "jour" ? "font-semibold" : ""}`}
                        >
                          <span className="min-w-16 flex-1">{r.label}</span>
                          <span className="num shrink-0 text-right">
                            <Amount f={r.line.revenueHt} />
                            <Delta cur={r.line.revenueHt} prev={r.prev?.revenueHt} />
                          </span>
                          <span className="num ml-auto w-30 shrink-0 text-right">
                            <Amount f={r.line.profitBeforeTax} revenue={r.line.revenueHt} strong />
                          </span>
                        </summary>
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-surface-2 p-2.5 text-xs">
                          <dt className="text-muted">Masse salariale</dt>
                          <dd className="num text-right">
                            <Amount
                              f={r.line.payroll}
                              average={!!avg?.payroll && r.line.payroll.value === avg.payroll}
                            />
                          </dd>
                          <dt className="text-muted">Coût d&apos;achat</dt>
                          <dd className="num text-right">
                            <Amount
                              f={r.line.costOfGoods}
                              average={!!avg?.cogs && r.line.costOfGoods.value === avg.cogs}
                            />
                          </dd>
                          {r.losses !== undefined && (
                            <>
                              <dt className="text-muted">Pertes</dt>
                              <dd className="num text-right">
                                {r.losses === null ? "—" : formatEUR(Money.of(r.losses))}
                              </dd>
                            </>
                          )}
                        </dl>
                      </details>
                    </li>
                  ))}
                </ul>
              </div>
            </PhoneFold>
          )}
          {b && (
            <div className="hidden overflow-x-auto sm:block">
              <PhoneTable className={tableClass}>
                <thead>
                  <tr>
                    <th>{unit}</th>
                    <th className="text-right">CA HT</th>
                    <th className="text-right">Masse salariale</th>
                    <th className="text-right">Coût d&apos;achat</th>
                    {withLosses && <th className="text-right">Pertes</th>}
                    <th className="text-right">Bénéfice avant impôt</th>
                  </tr>
                </thead>
                <tbody>
                  {b.hourly ? (
                    <>
                      {b.hourly.current.rows.map((r) => (
                        <tr key={r.hour} data-hour={r.hour}>
                          <Row
                            incomplete={incomplete}
                            label={r.label}
                            line={r.line}
                            prev={b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line}
                            losses={undefined}
                          />
                        </tr>
                      ))}
                      {b.hourly.current.untimedRow && (
                        <tr>
                          <Row
                            incomplete={incomplete}
                            label="Sans heure"
                            line={b.hourly.current.untimedRow}
                            prev={b.hourly.previous?.untimedRow ?? undefined}
                            losses={undefined}
                          />
                        </tr>
                      )}
                      <tr className="font-semibold">
                        <Row
                          incomplete={incomplete}
                          label="Journée"
                          line={b.rows[0]!.line}
                          prev={b.rows[0]!.compare?.line}
                          losses={undefined}
                        />
                      </tr>
                    </>
                  ) : (
                    <>
                      {b.rows.map((r) => (
                        <tr key={r.key} data-bucket={r.key}>
                          <Row
                            incomplete={incomplete}
                            label={
                              granularity === "day" ? (
                                <Link
                                  className="hover:text-accent hover:underline"
                                  href={q({ maille: "hour", jour: r.key })}
                                >
                                  {r.label}
                                </Link>
                              ) : (
                                r.label
                              )
                            }
                            line={r.line}
                            prev={r.compare?.line}
                            losses={withLosses ? lossesBetween(data!, r.period.from, r.period.to) : undefined}
                            sub={
                              r.compare
                                ? `vs ${frDate(r.compare.period.from)}/${r.compare.period.from.slice(2, 4)}`
                                : undefined
                            }
                            avg={avg}
                          />
                        </tr>
                      ))}
                      <tr className="font-semibold" data-bucket="total">
                        <Row
                          incomplete={incomplete}
                          label="Total"
                          line={totalLine(b.total.line, cur)}
                          prev={b.total.compare?.line}
                          losses={withLosses ? lossesBetween(data, b.period.from, b.period.to) : undefined}
                        />
                      </tr>
                    </>
                  )}
                </tbody>
              </PhoneTable>
            </div>
          )}
          {idle && (
            <p className="mt-3 text-xs text-muted" data-idle-charges>
              {idle}
            </p>
          )}
          <p className="mt-3 text-xs">
            <Link
              className="font-medium text-accent hover:underline"
              href={`/finance/benefice?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity })}`}
            >
              Impôt, plats et détail des charges dans Bénéfice
            </Link>
          </p>
        </Card>
      )}

      {links && (!empty || !!links.losses?.length || !!links.dishes?.length) && (
        <div className="mt-6 grid items-start gap-6 xl:grid-cols-3" data-section="money-links">
          {links.losses && (
            <Card data-section="money-losses">
              <CardTitle hint="Au prix d'achat, hors retours fournisseur.">Pertes par motif</CardTitle>
              {links.losses.length === 0 ? (
                <p className="text-sm text-muted">Aucune perte déclarée.</p>
              ) : (
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Motif</th>
                      <th className="text-right">{cur?.label}</th>
                      <th className="text-right">{y1?.label}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {links.losses.map((l) => (
                      <tr key={l.reason} data-loss={l.reason}>
                        <td>
                          {l.label}
                          <span className="block text-xs text-muted">{l.count} fois</span>
                        </td>
                        <td className="num text-right">
                          {l.amountHt === null ? missing : formatEUR(Money.of(l.amountHt))}
                        </td>
                        <td className="num text-right text-muted">
                          {l.previousHt === null ? "—" : formatEUR(Money.of(l.previousHt))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              )}
            </Card>
          )}
          <Card data-section="money-marketing">
            <CardTitle hint="Dépenses Marketing face au CA et aux tickets.">Marketing</CardTitle>
            {links.marketing.every((m) => m.spendHt === null) ? (
              <p className="text-sm text-muted" data-no-marketing>
                Aucune dépense Marketing enregistrée sur ces périodes.
              </p>
            ) : (
              <PhoneTable className={tableClass}>
                <thead>
                  <tr>
                    <th>
                      <span className="sr-only">Poste</span>
                    </th>
                    <th className="text-right">Dépensé</th>
                    <th className="text-right">CA HT</th>
                    <th className="text-right">Tickets</th>
                  </tr>
                </thead>
                <tbody>
                  {links.marketing.map((m) => {
                    const sh =
                      m.spendHt && m.revenueHt && !Money.of(m.revenueHt).isZero()
                        ? `${Money.of(m.spendHt).amount.div(Money.of(m.revenueHt).amount).times(100).toDecimalPlaces(1).toFixed(1).replace(".", ",")} %`
                        : null;
                    return (
                      <tr key={m.label} data-marketing={m.label}>
                        <td>{m.label}</td>
                        <td className="num text-right">
                          {m.spendHt === null ? "—" : formatEUR(Money.of(m.spendHt))}
                          {sh && <span className="block text-xs text-muted">{sh} du CA</span>}
                        </td>
                        <td className="num text-right text-muted">
                          {m.revenueHt === null ? "—" : formatEUR(Money.of(m.revenueHt))}
                        </td>
                        <td
                          className="num text-right text-muted"
                          data-tickets={m.groupedSales ? "groupees" : undefined}
                        >
                          {m.tickets === null ? (
                            m.groupedSales ? (
                              <span
                                data-manque="La caisse envoie des ventes regroupées, pas un ticket par client."
                                className="text-xs"
                                title="La caisse envoie des ventes regroupées, pas un ticket par client."
                              >
                                Donnée manquante
                              </span>
                            ) : (
                              "—"
                            )
                          ) : (
                            m.tickets.toLocaleString("fr-FR")
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </PhoneTable>
            )}
          </Card>
          {links.dishes && (
            <Card data-section="money-dishes">
              <CardTitle hint="Hausse fournisseur : prix de la carte à revoir.">Plats à revoir</CardTitle>
              {links.dishes.length === 0 ? (
                <p className="text-sm text-muted">Aucun plat touché par une hausse.</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {links.dishes.map((d) => (
                    <li key={d.id} className="flex items-start justify-between gap-3 py-2" data-dish={d.id}>
                      <span>
                        <Link className="font-medium hover:text-accent hover:underline" href={`/menus/${d.id}`}>
                          {d.name}
                        </Link>
                        <span className="block text-xs text-muted">
                          {d.products.slice(0, 2).join(", ")}
                          {d.products.length > 2 ? "…" : ""}
                        </span>
                      </span>
                      <span className="num shrink-0 text-right">
                        <span className="text-danger">+{formatEUR(Money.of(d.extraPerPortion))}</span>
                        <span className="block text-xs text-muted">
                          par portion{d.foodCostAfter ? ` · ${d.foodCostAfter.replace(".", ",")} %` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs">
                <Link className="font-medium text-accent hover:underline" href="/achats/prix/hausses">
                  Voir les hausses
                </Link>
              </p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
