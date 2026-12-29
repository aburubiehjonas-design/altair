import { PHONE_CARDS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { listInventories } from "@/lib/services/purchasing/stock";
import { EXPENSE_CATEGORIES, Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, EmptyState, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { countedOnce, firstNames } from "@/lib/purchasing/inventory-pair";
import { day } from "./cartes";

const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

/** Consommation réelle entre deux inventaires validés du même restaurant. */
export function ConsommationReelle({
  selection,
  validated,
  a,
  b,
  calc,
  calcError,
}: {
  selection: string;
  validated: Awaited<ReturnType<typeof listInventories>>;
  a?: string;
  b?: string;
  calc: Awaited<ReturnType<typeof consumptionBetween>> | null;
  calcError: string | null;
}) {
  const once = calc && countedOnce(calc.opening.lines, calc.closing.lines);
  // Écart avec les pages d'analyse, qui excluent ces produits : le montant dit d'où il vient (C03-345).
  const atEnd = new Set(calc?.closing.lines.map((l) => l.line.itemId));
  const uncounted =
    calc &&
    Money.sum(calc.opening.lines.filter((l) => !atEnd.has(l.line.itemId)).map((l) => Money.of(l.line.value ?? "0")));
  // Une catégorie négative se cachait derrière un total positif (CMD-345).
  const negative = calc?.byCategory.filter((c) => c.consumption.isNegative()) ?? [];
  return (
    <Card>
      <CardTitle
        action={
          <Link
            href={`/stocks/ratio-matiere${selection !== "all" ? `?e=${selection}` : ""}`}
            className="text-sm font-medium text-accent hover:underline"
            data-ratio-link
          >
            Ratio matière →
          </Link>
        }
      >
        Consommation réelle
      </CardTitle>
      {validated.length < 2 || !a || !b ? (
        <EmptyState title="Deux inventaires validés du même restaurant sont nécessaires">
          Comptez votre stock aujourd&apos;hui, puis à nouveau en fin de période : ALTAIR calcule ce que vous avez
          réellement consommé.
        </EmptyState>
      ) : (
        <>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
            {selection !== "all" && <input type="hidden" name="e" value={selection} />}
            <div>
              <label htmlFor="c-a" className="mb-1.5 block text-meta font-medium text-fg">
                Inventaire initial
              </label>
              <Select id="c-a" name="debut" defaultValue={a} className="h-9 text-meta">
                {validated.map((i) => (
                  <option key={i.inv.id} value={i.inv.id}>
                    {day(i.inv.countDate)} · {i.establishmentName}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="c-b" className="mb-1.5 block text-meta font-medium text-fg">
                Inventaire final
              </label>
              <Select id="c-b" name="fin" defaultValue={b} className="h-9 text-meta">
                {validated.map((i) => (
                  <option key={i.inv.id} value={i.inv.id}>
                    {day(i.inv.countDate)} · {i.establishmentName}
                  </option>
                ))}
              </Select>
            </div>
            <button className={buttonClass("secondary", "sm") + " h-9"}>Calculer</button>
          </form>
          {calcError && <Alert tone="warning" title={calcError} />}
          {calc && (
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS}`}>
                <thead>
                  <tr>
                    <th>Catégorie</th>
                    <th className="text-right">Stock initial</th>
                    <th className="text-right">+ Achats</th>
                    <th className="text-right">− Stock final</th>
                    <th className="text-right">= Consommation</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.byCategory.map((c) => (
                    <tr key={c.category}>
                      <td>{catLabel(c.category)}</td>
                      <td data-label="Stock initial" className="num text-right">
                        {formatEUR(c.opening)}
                      </td>
                      <td data-label="+ Achats" className="num text-right">
                        {formatEUR(c.purchases)}
                      </td>
                      <td data-label="− Stock final" className="num text-right">
                        {formatEUR(c.closing)}
                      </td>
                      <td data-label="= Consommation" className="num text-right font-medium">
                        {formatEUR(c.consumption)}
                      </td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td>Total</td>
                    <td data-label="Stock initial" className="num text-right">
                      {formatEUR(calc.total.opening)}
                    </td>
                    <td data-label="+ Achats" className="num text-right">
                      {formatEUR(calc.total.purchases)}
                    </td>
                    <td data-label="− Stock final" className="num text-right">
                      {formatEUR(calc.total.closing)}
                    </td>
                    <td data-label="= Consommation" className="num text-right">
                      {formatEUR(calc.total.consumption)}
                    </td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-3 text-xs text-muted">
                Du {day(calc.opening.inv.countDate)} au {day(calc.closing.inv.countDate)} · achats datés après
                l&apos;inventaire initial et jusqu&apos;au final inclus · statut : estimation de gestion (non validée
                par la comptabilité).
              </p>
              {calc.byCategory.some((c) => !c.transfers.isZero()) && (
                <p className="mt-2 text-xs text-muted" data-transferts>
                  « + Achats » comprend {formatEUR(calc.total.transfers)} de transferts entre vos restaurants (reçus
                  moins envoyés).
                </p>
              )}
              {once && once.onlyOpening.length + once.onlyClosing.length > 0 && (
                <div className="mt-3" data-counted-once>
                  <Alert tone="warning" title="Les deux inventaires n'ont pas compté les mêmes produits">
                    {once.onlyOpening.length > 0 && (
                      <p>
                        Pas comptés à la fin, donc considérés comme tout consommés : {firstNames(once.onlyOpening)}
                        {uncounted?.isZero() === false && ` (${formatEUR(uncounted)} de stock de départ)`}. « Théorique
                        / réel » et « Ratio matière » les laissent de côté : leur montant est donc différent.
                      </p>
                    )}
                    {once.onlyClosing.length > 0 && (
                      <p>
                        Pas comptés au début, donc la consommation paraît plus basse, sauf s&apos;ils ont été achetés
                        depuis : {firstNames(once.onlyClosing)}.
                      </p>
                    )}
                  </Alert>
                </div>
              )}
              {calc.unpricedDeliveries.length > 0 && (
                <div className="mt-3" data-unpriced-deliveries>
                  <Alert tone="warning" title="Des livraisons sans prix ne sont pas comptées">
                    Reçus sans prix ni facture : {firstNames(calc.unpricedDeliveries)}. La vraie consommation est donc
                    plus élevée. Elle se corrigera avec la facture.
                  </Alert>
                </div>
              )}
              {negative.length > 0 && (
                <div className="mt-3" data-consommation-negative>
                  <Alert
                    tone="warning"
                    title={`Consommation négative : ${negative.map((c) => catLabel(c.category)).join(", ")}`}
                  >
                    Le stock final dépasse le stock initial plus les achats : une facture manque probablement, ou un
                    comptage est erroné.
                  </Alert>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
