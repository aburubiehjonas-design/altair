/** Écart de stock (FIN-STOCK-006) : une ligne par produit compté, acheté, perdu, transféré ou vendu entre deux inventaires. */
import { anyUuid } from "@/lib/db/uuid-list";
import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { D, type Money, consumptionGap, turnover, valueStock, type Figure, type Reliability } from "@/lib/finance";
import { allFor } from "@/lib/db/concurrency";
import { COMP_LOSS_REASONS } from "@/lib/services/purchasing/stocks-niveaux";
import { stockMovementsUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { computeTheoreticalUnchecked } from "@/lib/services/purchasing/sales-recipes";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { day, type GapRow } from "@/lib/services/purchasing/ecart-stock-commun";

export type Consumption = Awaited<ReturnType<typeof consumptionBetween>>;
export type Theoretical = Awaited<ReturnType<typeof computeTheoreticalUnchecked>>;
type Method = Awaited<ReturnType<typeof getValuationMethod>>;

/** Lignes de l'écart, les plus gros montants inexpliqués d'abord. L'appelant a vérifié le droit et l'établissement. */
export async function gapRows(
  ctx: AccessContext,
  {
    cons,
    moves,
    theo,
    method,
    coverage,
    periodDays,
  }: {
    cons: Consumption;
    moves: Awaited<ReturnType<typeof stockMovementsUnchecked>>;
    theo: Theoretical;
    method: Method;
    coverage: Figure;
    periodDays: number;
  },
  dbx: DB,
): Promise<GapRow[]> {
  const a = cons.opening,
    b = cons.closing;
  const est = a.inv.establishmentId;
  const t = theo.theoretical;
  const aLines = new Map(a.lines.map((l) => [l.line.itemId, l])),
    bLines = new Map(b.lines.map((l) => [l.line.itemId, l]));
  const ids = new Set<string>([
    ...aLines.keys(),
    ...bLines.keys(),
    ...moves.purchased.keys(),
    ...moves.lost.keys(),
    ...moves.transferIn.keys(),
    ...moves.transferOut.keys(),
    ...(t.byItem?.keys() ?? []),
  ]);
  const items = ids.size
    ? await dbx
        .select({
          id: schema.purchaseItems.id,
          name: schema.purchaseItems.name,
          unit: schema.purchaseItems.unit,
          category: schema.purchaseItems.category,
          convertedAt: schema.purchaseItems.unitConvertedAt,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, [...ids])),
        )
    : [];
  const missingCost = items.filter((i) => !bLines.get(i.id)?.line.unitCost).map((i) => i.id);
  const [lots, prices] = missingCost.length
    ? await allFor(dbx, [
        async () =>
          method === "dernier_prix"
            ? new Map()
            : stockLotsUnchecked(ctx, est, a.inv.countDate, b.inv.countDate, missingCost, dbx),
        () => lastPricesUnchecked(ctx, [est], b.inv.countDate, missingCost, dbx),
      ])
    : [new Map(), new Map()];

  // Unité convertie entre les deux inventaires (fûts puis litres) : les deux comptages ne se comparent pas (C03-077).
  const countedOn = (i: { validatedAt: Date | null; createdAt: Date }) => i.validatedAt ?? i.createdAt;
  return items
    .map(({ convertedAt, ...item }) => {
      const unitChanged = !!convertedAt && countedOn(a.inv) < convertedAt && countedOn(b.inv) >= convertedAt;
      const oldUnit = !!convertedAt && countedOn(b.inv) < convertedAt;
      const al = aLines.get(item.id),
        bl = bLines.get(item.id);
      const opening = al ? new D(al.line.quantity) : new D(0),
        closing = bl ? new D(bl.line.quantity) : new D(0);
      // Entrées nettes = achats + transferts reçus − transferts envoyés (FIN-STOCK-008) : un transfert n'est pas une consommation.
      const transfers = (moves.transferIn.get(item.id) ?? new D(0)).minus(moves.transferOut.get(item.id) ?? new D(0));
      const purchased = (moves.purchased.get(item.id) ?? new D(0)).plus(transfers),
        lost = moves.lost.get(item.id) ?? new D(0);
      const covered = t.coveredItems.has(item.id) && !oldUnit;
      const theoretical = t.byItem === null ? null : covered ? (t.byItem.get(item.id) ?? new D(0)) : new D(0);
      const warnings: string[] = [];
      if (unitChanged) warnings.push("Unité changée entre les deux inventaires : produit exclu des totaux.");
      if (!al) warnings.push(`Non compté le ${day(a.inv.countDate)}, compté comme 0.`);
      if (!bl)
        warnings.push(
          al
            ? `Non compté le ${day(b.inv.countDate)} : stock final inconnu, produit exclu des totaux.`
            : `Non compté le ${day(b.inv.countDate)}, compté comme 0.`,
        );
      if (oldUnit)
        warnings.push(
          `Compté avant son passage en « ${item.unit} » : quantités dans l'ancienne unité, écart avec les fiches non calculé.`,
        );
      // Produit sans fiche : « non couvert » se lit dans sa ligne, et la page dit une fois ce que cela veut dire (C03-347).
      if (
        covered &&
        [...(moves.lossReasons.get(item.id) ?? [])].some((r) => (COMP_LOSS_REASONS as readonly string[]).includes(r))
      )
        warnings.push(
          "Pertes « offert » ou « repas du personnel » sur ce produit : déduites deux fois si aussi en caisse (K-119).",
        );
      let unitCost: D | null = bl?.line.unitCost ? new D(bl.line.unitCost) : null;
      if (!unitCost) {
        const draft = consumptionGap({ opening, purchased, closing, lost, theoretical, unitCost: null });
        const q = (draft.unexplained ?? draft.actual).abs();
        unitCost = valueStock(method, q.isZero() ? "1" : q, {
          baseline: al ? { quantity: al.line.quantity, unitCost: al.line.unitCost } : null,
          lots: lots.get(item.id) ?? [],
          lastPrice: prices.get(item.id)?.price ?? null,
        }).unitCost;
      }
      const g = consumptionGap({ opening, purchased, closing, lost, theoretical, unitCost });
      if (unitCost === null) warnings.push("Coût unitaire inconnu : écart non valorisé.");
      const turn = turnover(g.actual, opening, closing, periodDays);
      const reliability: Reliability = !al || !bl ? "low" : theoretical === null ? "none" : coverage.reliability;
      return {
        item,
        opening,
        purchased,
        closing,
        lost,
        transfers,
        actual: g.actual,
        theoretical: g.theoretical,
        unexplained: g.unexplained,
        covered,
        unitCost,
        values: g.values,
        rotation: turn.rotation,
        daysOfStock: turn.daysOfStock,
        reliability,
        warnings,
        uncountedAtClose: unitChanged || (!!al && !bl),
        unitChanged,
        countedAtOpen: !!al,
        countedAtClose: !!bl,
        openingOldUnit: unitChanged || oldUnit,
        closingOldUnit: oldUnit,
      };
    })
    .sort(byGap);
}

const sizeOf = (m: Money | null) => m?.amount.abs() ?? new D(-1);
/** Écart affiché d'un produit : seulement s'il est couvert par une fiche. Sans fiche, toute sa consommation passait pour un écart. */
const shownGap = (r: GapRow) => sizeOf(r.covered ? r.values.unexplained : null);
export function byGap(x: GapRow, y: GapRow): number {
  return (
    // Stock final inconnu : à la fin, son « écart » est tout son stock de départ et passait devant les vrais (C03-295).
    Number(x.uncountedAtClose) - Number(y.uncountedAtClose) ||
    shownGap(y).comparedTo(shownGap(x)) ||
    // Écarts non calculés : les plus grosses consommations d'abord, plutôt que l'ordre alphabétique (C03-348).
    sizeOf(y.values.actual).comparedTo(sizeOf(x.values.actual)) ||
    x.item.name.localeCompare(y.item.name, "fr")
  );
}
