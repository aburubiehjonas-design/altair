/** Fiche technique : tableau des ingrédients. */
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { D, grossQuantity, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { priceOrigin } from "@/lib/purchasing/price-origin";
import { frDecimal } from "../recipe-data";
import { pct, unitLabel, type Cout, type Donnees } from "./commun";

/** Quantité, prix, coût et part de chaque ingrédient. */
export function Ingredients({
  lines,
  cost,
  shares,
}: {
  lines: Donnees["lines"];
  cost: Cout;
  shares: Donnees["shares"];
}) {
  return (
    <Card>
      <CardTitle>Ingrédients</CardTitle>
      {!lines.length ? (
        <p className="text-sm text-muted">Aucun ingrédient.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
            <thead>
              <tr>
                <th>Ingrédient</th>
                <th className="text-right">Quantité</th>
                <th className="text-right">Prix HT</th>
                <th className="text-right">Coût</th>
                <th className="text-right">Part</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <LigneIngredient key={l.line.id} l={l} cost={cost.lineCosts[i]} share={shares[i]} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Un ingrédient ou une préparation. */
function LigneIngredient({
  l,
  cost,
  share,
}: {
  l: Donnees["lines"][number];
  cost: Cout["lineCosts"][number] | undefined;
  share: Donnees["shares"][number] | undefined;
}) {
  return (
    <tr>
      <td>
        {l.kind === "recipe" ? (
          <Link href={`/menus/${l.line.subRecipeId}`} className="text-accent hover:underline">
            {l.name}
          </Link>
        ) : (
          l.name
        )}
        {l.kind === "recipe" && <Badge className="ml-2">préparation</Badge>}
        {l.archived && (
          <span className="ml-2" data-line-archived>
            <Badge tone="warning">{l.kind === "recipe" ? "archivée" : "archivé, plus proposé à la commande"}</Badge>
          </span>
        )}
        {l.issue && (
          <span className="mt-1 block text-xs font-normal text-warning" data-line-issue>
            Coût inconnu : {l.issue}
          </span>
        )}
      </td>
      <td data-label="Quantité" className="num text-right">
        {formatQuantity(l.line.quantity)} {unitLabel(l.line.unit, l.line.quantity)}
        {l.line.wastePct && (
          <span className="block text-xs text-muted" data-waste={l.line.wastePct}>
            net · perte {frDecimal(l.line.wastePct)} % · brut{" "}
            {formatQuantity(
              new D(grossQuantity(l.line.quantity, l.line.wastePct)).toDecimalPlaces(3, D.ROUND_UP).toString(),
            )}
          </span>
        )}
      </td>
      <td data-label="Prix HT" className="num text-right">
        {l.kind === "recipe" ? (
          <span className="text-xs text-muted">voir la fiche</span>
        ) : l.price ? (
          <span title={priceOrigin(l.price)}>
            {formatUnitPrice(l.price.price)} / {l.itemUnit}
            {l.price.source === "catalogue" && <span className="ml-1 text-xs text-muted">cat.</span>}
          </span>
        ) : (
          <span
            data-manque="Aucun prix connu pour un ingrédient : ajoutez une facture, une réception ou une mercuriale."
            className="text-warning"
          >
            Donnée manquante
          </span>
        )}
      </td>
      <td data-label="Coût" className="num text-right">
        {/* Au téléphone, la part se lit à côté du coût : une ligne de moins par ingrédient. */}
        <span>
          {cost ? formatEUR(cost.round()) : "—"}
          {share && <span className="text-xs text-muted md:hidden"> {pct(share)}</span>}
        </span>
      </td>
      <td className="num text-right max-md:hidden!">
        {share ? (
          <span className="inline-flex items-center gap-2">
            <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-surface-3 sm:inline-block">
              <span className="block h-full bg-accent" style={{ width: `${share.toNumber()}%` }} />
            </span>
            {pct(share)}
          </span>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
}
