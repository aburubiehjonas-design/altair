import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, PROFIT_GRANULARITIES, evolutionText, formatEUR, isProfitGranularity, profitDelta, type Figure, type ProfitLine } from "@/lib/finance";
import { moneyLinks, myMoney, type MoneyLinks, type MyMoney } from "@/lib/services/my-money";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, Input, PageHeader, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";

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

function Amount({ f, revenue, strong = false, average = false }: { f: Figure; revenue?: Figure; strong?: boolean; average?: boolean }) {
  if (f.value === null) return missing;
  const m = Money.of(f.value);
  const s = revenue ? share(f, revenue) : null;
  return (
    <span className={strong ? `font-semibold ${m.isNegative() ? "text-danger" : ""}` : ""} data-average={average ? "" : undefined}>
      {formatEUR(m)}{average ? <span className="block text-[11px] font-normal text-muted">moyenne</span> : s && <span className="block text-[11px] font-normal text-muted">{s}</span>}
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

function Delta({ cur, prev }: { cur: Figure; prev: Figure | undefined }) {
  if (!prev) return null;
  const d = profitDelta(cur, prev);
  if (!d || d.pct === null) return null;
  const neg = d.amount.startsWith("-"), zero = Money.of(d.amount).isZero();
  return <span className={`block text-[11px] font-normal ${zero ? "text-muted" : neg ? "text-danger" : "text-success"}`}>{prev.value !== null && !Money.of(prev.value).isNegative() && !Money.of(prev.value).isZero()
    ? evolutionText(d.pct)
    // Base négative (perte l'an dernier) : un pourcentage n'a pas de sens, on montre l'écart en euros.
    : `${neg ? "" : "+"}${formatEUR(Money.of(d.amount))}`}</span>;
}

function Row({ label, line, prev, losses, sub, avg }: { label: React.ReactNode; line: ProfitLine; prev?: ProfitLine; losses: string | null | undefined; sub?: string; avg?: { payroll: string | null; cogs: string | null } }) {
  return (
    <>
      <td className="whitespace-nowrap">{label}{sub && <span className="block text-[11px] text-muted">{sub}</span>}</td>
      <td className="num text-right"><Amount f={line.revenueHt} /><Delta cur={line.revenueHt} prev={prev?.revenueHt} /></td>
      <td className="num text-right"><Amount f={line.payroll} revenue={line.revenueHt} average={!!avg?.payroll && line.payroll.value === avg.payroll} /></td>
      <td className="num text-right"><Amount f={line.costOfGoods} revenue={line.revenueHt} average={!!avg?.cogs && line.costOfGoods.value === avg.cogs} /></td>
      {losses !== undefined && <td className="num text-right text-muted">{losses === null ? "—" : formatEUR(Money.of(losses))}</td>}
      <td className="num text-right"><Amount f={line.profitBeforeTax} revenue={line.revenueHt} strong /><Delta cur={line.profitBeforeTax} prev={prev?.profitBeforeTax} /></td>
    </>
  );
}

/** Audit Finance F-13 (v0.459) : le total du tableau reprend les cartes du haut (même période), au centime près. */
function totalLine(line: ProfitLine, cur: MyMoney["years"][number] | undefined): ProfitLine {
  if (!cur) return line;
  const card = (k: string) => cur.cards.find((c) => c.key === k)?.amount;
  const pick = (f: Figure | undefined, fallback: Figure) => (f && f.value !== null ? { ...fallback, value: Money.of(f.value).round().toFixed() } : fallback);
  return { ...line, revenueHt: pick(card("revenue"), line.revenueHt), profitBeforeTax: pick(card("profit"), line.profitBeforeTax),
    payroll: pick(card("payroll"), line.payroll), costOfGoods: pick(card("purchases"), line.costOfGoods) };
}

function lossesBetween(data: MyMoney, from: string, to: string): string | null {
  let sum: Money | null = null;
  for (const [d, v] of data.lossesByDay) if (d >= from && d <= to) sum = (sum ?? Money.zero()).add(Money.of(v));
  return sum ? sum.round().toFixed() : null;
}

export default async function MyMoneyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const granularity = isProfitGranularity(one(sp.maille)) ? one(sp.maille) as "hour" | "day" | "week" | "month" : "day";
  const hourDate = one(sp.jour) ?? null;
  const canSales = hasPermission(s.ctx, "sales.view");

  let data: MyMoney | null = null;
  const error = !canSales ? "Ces chiffres partent des ventes : il faut aussi le droit « Ventes »." : null;
  if (canSales && !scope.error) data = await myMoney(s.ctx, scope.establishmentIds, scope.period, { granularity, hourDate });
  const links: MoneyLinks | null = data ? await moneyLinks(s.ctx, scope.establishmentIds, data, todayParis()) : null;

  const q = (over: Record<string, string>) => `/finance/mon-argent?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity, ...(hourDate ? { jour: hourDate } : {}), ...over })}`;
  const [cur, y1, y2] = data?.years ?? [];
  const b = data?.breakdown;
  const withLosses = !!data?.canSeeLosses && granularity !== "hour";
  const avg = b && !b.hourly ? { payroll: flatColumn(b.rows.map((r) => r.line), (l) => l.payroll), cogs: flatColumn(b.rows.map((r) => r.line), (l) => l.costOfGoods) } : undefined;
  const unit = granularity === "day" ? "Jour" : granularity === "week" ? "Semaine" : granularity === "month" ? "Mois" : "Heure";

  return (
    <>
      <PageHeader eyebrow="Finance" title="Mon argent"
        description="Estimation de gestion. Pennylane reste la comptabilité officielle."
        actions={<ScopeFilter action="/finance/mon-argent" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to}
          hidden={{ maille: granularity, ...(hourDate ? { jour: hourDate } : {}) }} />} />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      {error && <Alert tone="warning" title={error} />}

      {cur && (
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4" data-section="money-cards">
          {cur.cards.map((c) => {
            const p1 = y1?.cards.find((x) => x.key === c.key), p2 = y2?.cards.find((x) => x.key === c.key);
            return <FigureCard key={c.key} figure={c.amount} share={c.share} shareBase={c.shareBase} emphasis={c.key === "profit"} lowerIsBetter={c.lowerIsBetter}
              previous={p1?.amount} previousLabel={y1?.label} previous2={p2?.amount} previous2Label={y2?.label} />;
          })}
        </div>
      )}

      {data && (
        <Card className="mt-6" data-section="money-table">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Maille">
              {PROFIT_GRANULARITIES.map((g) => (
                <Link key={g.code} href={q({ maille: g.code })} role="tab" aria-selected={g.code === granularity}
                  className={`rounded-full border px-3.5 py-1.5 text-sm ${g.code === granularity ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`}>{g.label}</Link>
              ))}
            </div>
            {granularity === "hour" && (
              <form method="get" action="/finance/mon-argent" className="flex items-end gap-2" aria-label="Choisir le jour">
                {Object.entries({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: "hour" }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                <div><label htmlFor="m-jour" className="sr-only">Jour</label><Input id="m-jour" type="date" name="jour" min={scope.period.from} max={scope.period.to} defaultValue={b?.hourly?.date ?? scope.period.to} className="h-9 text-[13px]" /></div>
                <button type="submit" className="h-9 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2">Voir</button>
              </form>
            )}
          </div>
          {data.breakdownError && <Alert tone="warning" title={data.breakdownError} />}
          {b && (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>{unit}</th><th className="text-right">CA HT</th><th className="text-right">Masse salariale</th><th className="text-right">Coût d&apos;achat</th>
                    {withLosses && <th className="text-right">Pertes</th>}<th className="text-right">Bénéfice avant impôt</th>
                  </tr>
                </thead>
                <tbody>
                  {b.hourly ? (
                    <>
                      {b.hourly.current.rows.map((r) => (
                        <tr key={r.hour} data-hour={r.hour}><Row label={r.label} line={r.line} prev={b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line} losses={undefined} /></tr>
                      ))}
                      {b.hourly.current.untimedRow && <tr><Row label="Sans heure" line={b.hourly.current.untimedRow} prev={b.hourly.previous?.untimedRow ?? undefined} losses={undefined} /></tr>}
                      <tr className="font-semibold"><Row label="Journée" line={b.rows[0]!.line} prev={b.rows[0]!.compare?.line} losses={undefined} /></tr>
                    </>
                  ) : (
                    <>
                      {b.rows.map((r) => (
                        <tr key={r.key} data-bucket={r.key}>
                          <Row label={granularity === "day" ? <Link className="hover:text-accent hover:underline" href={q({ maille: "hour", jour: r.key })}>{r.label}</Link> : r.label}
                            line={r.line} prev={r.compare?.line} losses={withLosses ? lossesBetween(data!, r.period.from, r.period.to) : undefined}
                            sub={r.compare ? `vs ${frDate(r.compare.period.from)}/${r.compare.period.from.slice(2, 4)}` : undefined} avg={avg} />
                        </tr>
                      ))}
                      <tr className="font-semibold" data-bucket="total"><Row label="Total" line={totalLine(b.total.line, cur)} prev={b.total.compare?.line} losses={withLosses ? lossesBetween(data, b.period.from, b.period.to) : undefined} /></tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs"><Link className="font-medium text-accent hover:underline" href={`/finance/benefice?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity })}`}>Impôt, plats et détail des charges dans Bénéfice</Link></p>
        </Card>
      )}

      {links && (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-3" data-section="money-links">
          {links.losses && (
            <Card data-section="money-losses">
              <CardTitle hint="Au prix d'achat, hors retours fournisseur.">Pertes par motif</CardTitle>
              {links.losses.length === 0 ? <p className="text-sm text-muted">Aucune perte déclarée.</p> : (
                <table className={tableClass}>
                  <thead><tr><th>Motif</th><th className="text-right">{cur?.label}</th><th className="text-right">{y1?.label}</th></tr></thead>
                  <tbody>
                    {links.losses.map((l) => (
                      <tr key={l.reason} data-loss={l.reason}>
                        <td>{l.label}<span className="block text-[11px] text-muted">{l.count} fois</span></td>
                        <td className="num text-right">{l.amountHt === null ? missing : formatEUR(Money.of(l.amountHt))}</td>
                        <td className="num text-right text-muted">{l.previousHt === null ? "—" : formatEUR(Money.of(l.previousHt))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )}
          <Card data-section="money-marketing">
            <CardTitle hint="Dépenses Marketing face au CA et aux tickets.">Marketing</CardTitle>
            <table className={tableClass}>
              <thead><tr><th /><th className="text-right">Dépensé</th><th className="text-right">CA HT</th><th className="text-right">Tickets</th></tr></thead>
              <tbody>
                {links.marketing.map((m) => {
                  const sh = m.spendHt && m.revenueHt && !Money.of(m.revenueHt).isZero() ? `${Money.of(m.spendHt).amount.div(Money.of(m.revenueHt).amount).times(100).toDecimalPlaces(1).toFixed(1).replace(".", ",")} %` : null;
                  return (
                    <tr key={m.label} data-marketing={m.label}>
                      <td>{m.label}</td>
                      <td className="num text-right">{m.spendHt === null ? "—" : formatEUR(Money.of(m.spendHt))}{sh && <span className="block text-[11px] text-muted">{sh} du CA</span>}</td>
                      <td className="num text-right text-muted">{m.revenueHt === null ? "—" : formatEUR(Money.of(m.revenueHt))}</td>
                      <td className="num text-right text-muted">{m.tickets === null ? "—" : m.tickets.toLocaleString("fr-FR")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          {links.dishes && (
            <Card data-section="money-dishes">
              <CardTitle hint="Hausse fournisseur : prix de la carte à revoir.">Plats à revoir</CardTitle>
              {links.dishes.length === 0 ? <p className="text-sm text-muted">Aucun plat touché par une hausse.</p> : (
                <ul className="divide-y divide-border text-sm">
                  {links.dishes.map((d) => (
                    <li key={d.id} className="flex items-start justify-between gap-3 py-2" data-dish={d.id}>
                      <span><Link className="font-medium hover:text-accent hover:underline" href={`/menus/${d.id}`}>{d.name}</Link><span className="block text-[11px] text-muted">{d.products.slice(0, 2).join(", ")}{d.products.length > 2 ? "…" : ""}</span></span>
                      <span className="num shrink-0 text-right"><span className="text-danger">+{formatEUR(Money.of(d.extraPerPortion))}</span><span className="block text-[11px] text-muted">par portion{d.foodCostAfter ? ` · ${d.foodCostAfter.replace(".", ",")} %` : ""}</span></span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs"><Link className="font-medium text-accent hover:underline" href="/achats/prix/hausses">Voir les hausses</Link></p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
