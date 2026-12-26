import type { AccessContext } from "@/lib/auth/permissions";
import {
  Money,
  evolutionText,
  formatEUR,
  formatEcart,
  profitDelta,
  type Figure,
  type MoneyCard,
  type Period,
} from "@/lib/finance";
import { establishmentsMoney } from "@/lib/services/team/my-money";
import { purchasesGap } from "@/lib/finance/purchases-check";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { PhoneTable } from "@/components/ui/phone-table";
import { RestaurantLink } from "@/components/ui/restaurant-link";

const card = (cards: MoneyCard[], key: MoneyCard["key"]) => cards.find((c) => c.key === key);
/** Achats bien plus bas que l'an dernier, ou coût pas encore connu : la hausse de bénéfice ne s'affiche pas en vert (C19-232, C19-237). */
const purchasesMissing = (r: { current: MoneyCard[]; previous: MoneyCard[] }) => {
  const side = (cards: MoneyCard[]) => ({
    purchasesHt: card(cards, "purchases")?.amount.value ?? null,
    revenueHt: card(cards, "revenue")?.amount.value ?? null,
  });
  const value = (cards: MoneyCard[], key: MoneyCard["key"]) => card(cards, key)?.amount.value ?? null;
  return (
    (["purchases", "payroll"] as const).some((k) => value(r.current, k) === null && value(r.previous, k) !== null) ||
    purchasesGap(side(r.current), side(r.previous)) !== null
  );
};
const missing = <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span>;

function Evolution({
  cur,
  prev,
  label,
  incomplete,
}: {
  cur?: Figure;
  prev?: Figure;
  label: string;
  incomplete?: boolean;
}) {
  const d = cur && prev ? profitDelta(cur, prev) : null;
  if (!d) return null;
  const down = d.amount.startsWith("-");
  // Base nulle ou négative : un pourcentage n'a pas de sens, on montre l'écart en euros.
  const usable = d.pct !== null && prev!.value !== null && !Money.of(prev!.value).isNegative();
  return (
    <span
      className={`block text-xs font-normal ${Money.of(d.amount).isZero() ? "text-muted" : down ? "text-danger" : incomplete ? "text-muted" : "text-success"}`}
    >
      {usable ? evolutionText(d.pct!) : formatEcart(Money.of(d.amount))} / {label}
    </span>
  );
}

function Amount({ c }: { c: MoneyCard | undefined }) {
  if (!c || c.amount.value === null) return missing;
  const m = Money.of(c.amount.value);
  return <span className={m.isNegative() ? "text-danger" : ""}>{formatEUR(m)}</span>;
}
const Share = ({ c }: { c: MoneyCard | undefined }) =>
  c?.share?.value ? <span>{c.share.value.replace(".", ",")} %</span> : missing;

/** Restaurants côte à côte (C19-014) : mêmes calculs que les cartes du haut, du plus gros au plus petit chiffre d'affaires. */
export async function EstablishmentComparison({
  ctx,
  establishments,
  period,
  previousLabel,
}: {
  ctx: AccessContext;
  establishments: { id: string; name: string }[];
  period: Period;
  previousLabel: string;
}) {
  const rows = await establishmentsMoney(
    ctx,
    establishments.map((e) => e.id),
    period,
  );
  const revenue = (r: (typeof rows)[number]) => card(r.current, "revenue")?.amount.value ?? null;
  rows.sort((a, b) => {
    const [x, y] = [revenue(a), revenue(b)];
    return x === null ? (y === null ? 0 : 1) : y === null ? -1 : Money.of(y).compare(Money.of(x));
  });
  const nameOf = new Map(establishments.map((e) => [e.id, e.name]));
  return (
    <Card className="mt-6" data-section="money-establishments">
      <CardTitle hint="Mêmes calculs que les chiffres du haut, restaurant par restaurant. Les pourcentages sont des parts du chiffre d'affaires HT.">
        Par restaurant
      </CardTitle>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Restaurant</th>
              <th className="text-right">CA HT</th>
              <th className="text-right">Personnel</th>
              <th className="text-right">Achats</th>
              <th className="text-right">Bénéfice avant impôt</th>
              <th className="text-right">Bénéfice en % du CA</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-establishment={r.id}>
                <td className="font-medium">
                  <RestaurantLink
                    href={`/finance/mon-argent?${new URLSearchParams({ e: r.id, from: period.from, to: period.to })}`}
                    className="text-accent hover:underline"
                  >
                    {nameOf.get(r.id)}
                  </RestaurantLink>
                </td>
                <td className="num text-right">
                  <Amount c={card(r.current, "revenue")} />
                  <Evolution
                    cur={card(r.current, "revenue")?.amount}
                    prev={card(r.previous, "revenue")?.amount}
                    label={previousLabel}
                  />
                </td>
                <td className="num text-right">
                  <Share c={card(r.current, "payroll")} />
                </td>
                <td className="num text-right">
                  <Share c={card(r.current, "purchases")} />
                </td>
                <td className="num text-right font-semibold">
                  <Amount c={card(r.current, "profit")} />
                  <Evolution
                    cur={card(r.current, "profit")?.amount}
                    prev={card(r.previous, "profit")?.amount}
                    label={previousLabel}
                    incomplete={purchasesMissing(r)}
                  />
                </td>
                <td className="num text-right">
                  <Share c={card(r.current, "profit")} />
                </td>
              </tr>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}
