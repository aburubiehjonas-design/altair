import { Money, evolutionText, formatEUR, formatEcart, profitDelta, type Figure, type ProfitLine } from "@/lib/finance";
import { type MyMoney } from "@/lib/services/team/my-money";

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
export const missing = <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span>;

/** Part du CA d'un montant (« 31,2 % »), rien si l'un manque ou si les remboursements dépassent les ventes (C19-405). */
export function share(amount: Figure, revenue: Figure) {
  if (amount.value === null || revenue.value === null) return null;
  const r = Money.of(revenue.value);
  if (!r.amount.gt(0)) return null;
  return `${Money.of(amount.value).amount.div(r.amount).times(100).toDecimalPlaces(1).toFixed(1).replace(".", ",")} %`;
}

export function Amount({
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
export function flatColumn(lines: ProfitLine[], pick: (l: ProfitLine) => Figure): string | null {
  const v = lines.map((l) => pick(l).value).filter((x): x is string => x !== null && !Money.of(x).isZero());
  const count = new Map<string, number>();
  for (const x of v) count.set(x, (count.get(x) ?? 0) + 1);
  const [mode, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  // Le même montant sur au moins 3 lignes et 60 % du tableau : part d'une charge répartie, pas le vrai coût du jour.
  return mode && n >= 3 && n * 10 >= v.length * 6 ? mode : null;
}

export function Delta({ cur, prev, incomplete }: { cur: Figure; prev: Figure | undefined; incomplete?: boolean }) {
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
          formatEcart(Money.of(d.amount))}
    </span>
  );
}

/** Les cases d'une ligne. Une fonction, pas un composant : PhoneTable lit les vraies cases. */
export function moneyCells({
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
export function afterTaxCard(cur: MyMoney["years"][number], total: ProfitLine, prevTotal: ProfitLine | null) {
  const profit = cur.cards.find((c) => c.key === "profit")?.amount;
  const revenue = cur.cards.find((c) => c.key === "revenue")?.amount;
  if (!profit) return null;
  const value =
    profit.value !== null && total.tax.value !== null && total.profitAfterTax.value !== null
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
    value !== null && revenue?.value && Money.of(revenue.value).amount.gt(0)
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
export function briefOf(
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

export function lossesBetween(data: MyMoney, from: string, to: string): string | null {
  let sum: Money | null = null;
  for (const [d, v] of data.lossesByDay) if (d >= from && d <= to) sum = (sum ?? Money.zero()).add(Money.of(v));
  return sum ? sum.round().toFixed() : null;
}
