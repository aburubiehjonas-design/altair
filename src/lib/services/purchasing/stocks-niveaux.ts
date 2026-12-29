import { rangerParNom } from "@/lib/format/ordre";
import { and, eq, inArray, isNull, asc, lte, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  D,
  type ValuationInput,
  Money,
  type ValuationMethod,
  type DataStatus,
  type Reliability,
  type Figure,
  valueStock,
  addDays,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type PriceSource, lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { uniteChangeeUnchecked } from "@/lib/services/purchasing/stock-commun";
import { getValuationMethod, stockLotsUnchecked } from "@/lib/services/purchasing/valuation";
import { computeTheoreticalUnchecked, coverageFigure } from "@/lib/services/purchasing/sales-recipes";
import { ProductError, qty, isUuid, today, parisDay } from "@/lib/services/purchasing/products-commun";
import { stockMovementsUnchecked, lastCountsBeforeUnchecked } from "@/lib/services/purchasing/stocks-mouvements";

/** Jours de surstock : entier de 1 à 365, vide = aucun seuil propre au produit (réglage de l'établissement). */
export function parseOverstockDays(raw: string | null | undefined): number | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^\d{1,3}$/.test(v) || Number.parseInt(v, 10) < 1 || Number.parseInt(v, 10) > 365)
    throw new ProductError("Seuil de surstock invalide : nombre de jours entre 1 et 365.");
  return Number.parseInt(v, 10);
}

/**
 * Seuils par produit. `overstockDays` absent (undefined) = inchangé : le formulaire des seuils et les appels existants gardent leur sens.
 */
export async function saveStockSettings(
  ctx: AccessContext,
  establishmentId: string,
  rows: {
    itemId: string;
    minStock?: string | null;
    targetStock?: string | null;
    overstockDays?: string | null;
    /** Unité affichée pendant la saisie : « 2 fûts » enregistrés après un passage en litres devenaient 2 L. */
    unit?: string;
  }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  // Seules les lignes changées arrivent ici : « Ligne 1 » ne désignait pas la première de l'écran. Le produit est nommé.
  const faute = async (itemId: string, texte: string) => {
    const [it] = isUuid(itemId)
      ? await dbx
          .select({ name: schema.purchaseItems.name })
          .from(schema.purchaseItems)
          .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), eq(schema.purchaseItems.id, itemId)))
      : [];
    return new ProductError(it ? `« ${it.name} » : ${texte}` : "Produit inconnu.");
  };
  const parsed: {
    itemId: string;
    minStock: string | null;
    targetStock: string | null;
    overstockDays?: number | null;
  }[] = [];
  for (const r of rows) {
    const min = qty("Stock minimum").safeParse(r.minStock),
      target = qty("Stock cible").safeParse(r.targetStock);
    if (!isUuid(r.itemId) || !min.success || !target.success) {
      const texte = (min.error ?? target.error)?.issues[0]?.message ?? "Seuil invalide";
      throw await faute(
        r.itemId,
        texte.charAt(0).toLowerCase() + texte.slice(1) + (texte.endsWith("invalide") ? " (ex. 2,5)." : ""),
      );
    }
    if (min.data && target.data && new D(target.data).lt(min.data))
      throw await faute(r.itemId, "le stock cible doit être au moins égal au stock minimum.");
    let overstockDays: number | null | undefined;
    try {
      overstockDays = r.overstockDays === undefined ? undefined : parseOverstockDays(r.overstockDays);
    } catch (e) {
      const texte = (e as Error).message;
      throw await faute(r.itemId, texte.charAt(0).toLowerCase() + texte.slice(1));
    }
    parsed.push({
      itemId: r.itemId,
      minStock: min.data,
      targetStock: target.data,
      ...(overstockDays !== undefined ? { overstockDays } : {}),
    });
  }
  if (!parsed.length) return 0;
  const owned = await dbx
    .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        inArray(
          schema.purchaseItems.id,
          parsed.map((p) => p.itemId),
        ),
      ),
    );
  if (owned.length !== new Set(parsed.map((p) => p.itemId)).size) throw new ProductError("Produit inconnu.");
  const seen = new Map(rows.map((r) => [r.itemId, r.unit]));
  await dbx.transaction(async (tx) => {
    const moved = await uniteChangeeUnchecked(
      tx,
      ctx.organizationId,
      new Map(owned.map((i) => [i.id, seen.get(i.id) || i.unit])),
    );
    if (moved)
      throw new ProductError(
        `« ${moved.name} » se compte maintenant en ${moved.unit} : rechargez la page, puis vérifiez ses seuils.`,
        { code: "conflit" },
      );
    for (const p of parsed) {
      await tx
        .insert(schema.itemStockSettings)
        .values({ organizationId: ctx.organizationId, establishmentId, ...p })
        .onConflictDoUpdate({
          target: [schema.itemStockSettings.establishmentId, schema.itemStockSettings.itemId],
          set: {
            minStock: p.minStock,
            targetStock: p.targetStock,
            ...("overstockDays" in p ? { overstockDays: p.overstockDays } : {}),
            updatedAt: new Date(),
          },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.settings_saved",
      entityType: "establishment",
      entityId: establishmentId,
      after: { rows: parsed },
    });
  });
  return parsed.length;
}

/** Motifs de perte qui peuvent doubler un offert déjà présent en caisse (K-119). */
export const COMP_LOSS_REASONS = ["offert", "repas_personnel"] as const;

export type StockStatus = "inconnu" | "rupture" | "sous_minimum" | "ok";
export interface StockRow {
  item: typeof schema.purchaseItems.$inferSelect;
  /** null = aucun inventaire validé, ou produit laissé vide au dernier inventaire (`uncounted`) : « Donnée manquante ». */
  quantity: D | null;
  /** Laissé vide au dernier inventaire validé (vide = non compté) sans rien qui prouve un stock nul : inconnu, pas 0. */
  uncounted: boolean;
  baseline: { date: string; quantity: D } | null;
  purchased: D;
  lost: D;
  /** Transferts reçus d'un autre établissement et envoyés, depuis le dernier inventaire (FIN-STOCK-008). */
  transferredIn: D;
  transferredOut: D;
  price: { price: string; date: string; supplier: string; source: PriceSource; supplierId?: string | null } | null;
  /** Données de valorisation (stock de départ, couches d'entrée, dernier prix) : coût de sortie d'un transfert. */
  valuationInput: ValuationInput;
  /** Valeur selon la méthode de l'organisation (null = prix inconnu ou stock inconnu). */
  value: Money | null;
  /** Coût unitaire HT retenu par la méthode de valorisation. */
  unitCost: D | null;
  method: ValuationMethod;
  minStock: D | null;
  targetStock: D | null;
  status: StockStatus;
  /** Quantité à commander pour atteindre le stock cible (null si cible ou stock inconnu). */
  toOrder: D | null;
  lastMovement: string | null;
  /**
   * Dernière entrée de stock (inventaire validé où le produit est compté, achat ou réception, transfert reçu), ou null :
   * repère d'un épisode de réapprovisionnement (clé d'occurrence des automatisations, v0.88). Une perte ou une vente ne la change pas.
   */
  lastInflow: string | null;
  /** Seuil de surstock propre au produit, en jours (FIN-STOCK-007) ; null = réglage de l'établissement. */
  overstockDays: number | null;
  /** Stock théorique (FIN-STOCK-005), chiffre séparé : null si non demandé. Ne modifie jamais quantity (stock compté). */
  theoretical: TheoreticalStock | null;
  /**
   * Stock qui fixe l'état et la quantité à commander (K-118) : « compte » par défaut ; « theorique » si l'établissement l'a choisi
   * ET que le théorique est calculable et couvert pour ce produit (sinon repli sur le compté). La valeur reste au compté.
   */
  levelSource: "compte" | "theorique";
  levelQuantity: D | null;
}

/** Base des états et des quantités à commander d'un établissement (K-118). */
export async function stockLevelBasisUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
): Promise<"compte" | "theorique"> {
  const R = schema.stockRotationSettings;
  const [r] = await dbx
    .select({ b: R.levelBasis })
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.establishmentId, establishmentId)));
  return r?.b === "theorique" ? "theorique" : "compte";
}

export interface TheoreticalStock {
  /** Consommation théorique depuis le dernier inventaire ; null = « Donnée manquante » (aucun inventaire ou aucune vente). */
  consumed: D | null;
  /** quantity − consumed ; null si l'un des deux est inconnu. Peut être négatif (signalé). */
  quantity: D | null;
  /** false = produit présent dans aucune fiche ayant une correspondance : consommation calculée 0, « non couvert ». */
  covered: boolean;
  status: DataStatus;
  reliability: Reliability;
  warnings: string[];
  /** Couverture des ventes de la fenêtre (même objet pour toutes les lignes). */
  coverage: Figure;
  since: string | null;
}

/**
 * Lectures indépendantes (v0.666) : ensemble sur le pool, l'une après l'autre dans une transaction (un seul client ; pg
 * déconseille deux requêtes à la fois sur le même client).
 */
async function together<T extends readonly unknown[]>(
  dbx: DB,
  tasks: { readonly [K in keyof T]: () => Promise<T[K]> },
): Promise<T> {
  if (dbx === defaultDb) return (await Promise.all(tasks.map((t) => t()))) as unknown as T;
  const out: unknown[] = [];
  for (const t of tasks) out.push(await t());
  return out as unknown as T;
}

/**
 * Stock en continu d'un établissement à une date (incluse) :
 * quantité du dernier inventaire validé (0 pour un produit non compté) + achats nets (factures − avoirs liés au produit,
 * datés après l'inventaire) + transferts reçus − transferts envoyés − pertes non annulées datées après l'inventaire.
 */
export async function stockLevels(
  ctx: AccessContext,
  establishmentId: string,
  opts: { asOf?: string; includeArchived?: boolean; theoretical?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<StockRow[]> {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const asOf = opts.asOf ?? today();
  // Rapidité (v0.666) : les lectures indépendantes partent ensemble (avant : dix allers-retours l'un après l'autre).
  const [items, [inv], settingRows, method, basis] = await together(dbx, [
    () =>
      dbx
        .select()
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
            opts.includeArchived ? undefined : isNull(schema.purchaseItems.archivedAt),
          ),
        )
        .orderBy(asc(schema.purchaseItems.name))
        .then((l) => rangerParNom(l, (x) => x.name)),
    () =>
      dbx
        .select()
        .from(schema.inventories)
        .where(
          and(
            eq(schema.inventories.organizationId, ctx.organizationId),
            eq(schema.inventories.establishmentId, establishmentId),
            eq(schema.inventories.status, "validated"),
            lte(schema.inventories.countDate, asOf),
          ),
        )
        .orderBy(desc(schema.inventories.countDate))
        .limit(1),
    () =>
      dbx
        .select()
        .from(schema.itemStockSettings)
        .where(
          and(
            eq(schema.itemStockSettings.organizationId, ctx.organizationId),
            eq(schema.itemStockSettings.establishmentId, establishmentId),
          ),
        ),
    () => getValuationMethod(ctx, dbx),
    () => stockLevelBasisUnchecked(ctx, establishmentId, dbx),
  ] as const);
  if (!items.length) return [];
  const settings = new Map(settingRows.map((s) => [s.itemId, s]));
  const [invLines, prices, lots, movements, earlier] = await together(dbx, [
    () =>
      inv
        ? dbx.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, inv.id))
        : Promise.resolve([]),
    () =>
      lastPricesUnchecked(
        ctx,
        [establishmentId],
        asOf,
        items.map((i) => i.id),
        dbx,
      ),
    () =>
      method === "dernier_prix"
        ? Promise.resolve(new Map())
        : stockLotsUnchecked(ctx, establishmentId, inv?.countDate ?? null, asOf, undefined, dbx),
    () => stockMovementsUnchecked(ctx, establishmentId, inv?.countDate ?? null, asOf, dbx),
    () => (inv ? lastCountsBeforeUnchecked(ctx, establishmentId, inv.countDate, dbx) : Promise.resolve(new Map())),
  ] as const);
  const counted = new Map<string, D>(),
    countedCost = new Map<string, string | null>();
  for (const l of invLines) {
    counted.set(l.itemId, new D(l.quantity));
    countedCost.set(l.itemId, l.unitCost);
  }
  const { purchased, lost, last, lossReasons, lastInflow, lastInflowBefore, transferIn, transferOut } = movements;
  const bump = (m: Map<string, string>, k: string, d: string) => {
    if (!m.has(k) || m.get(k)! < d) m.set(k, d);
  };
  if (inv)
    for (const id of counted.keys()) {
      bump(last, id, inv.countDate);
      bump(lastInflow, id, inv.countDate);
    }
  const theo =
    opts.theoretical || basis === "theorique"
      ? await theoreticalSinceInventory(ctx, establishmentId, inv?.countDate ?? null, asOf, dbx)
      : null;

  /**
   * Vide au dernier inventaire = non compté, jamais 0 (K-026, audit 360° C03-002). Si le produit était là avant (dernier
   * comptage non nul, ou entrée entre ce comptage et l'inventaire), ou s'il n'a jamais été vu, son stock est inconnu : le
   * prendre à 0 annonçait une rupture et faisait recommander un produit présent. Il part de 0 seulement s'il était épuisé au
   * comptage d'avant, ou si sa première entrée date d'après l'inventaire.
   */
  const stockUnknown = (id: string) => {
    const prev = earlier.get(id);
    const inflow = lastInflowBefore.get(id);
    if (!prev) return !!inflow || !lastInflow.has(id);
    return new D(prev.quantity).gt(0) || (!!inflow && inflow > prev.date);
  };

  return items.map((item) => {
    const p = purchased.get(item.id) ?? new D(0),
      l = lost.get(item.id) ?? new D(0);
    const tin = transferIn.get(item.id) ?? new D(0),
      tout = transferOut.get(item.id) ?? new D(0);
    // Compté en fûts, suivi en litres depuis : ce nombre ne vaut plus rien, le produit est à recompter (C03-077).
    const oldUnit = !!inv && countedInOldUnit(inv, item.unitConvertedAt, asOf);
    const uncounted = oldUnit || (!!inv && !counted.has(item.id) && stockUnknown(item.id));
    const base = !inv || uncounted ? null : (counted.get(item.id) ?? new D(0));
    const quantity = base === null ? null : base.plus(p).plus(tin).minus(tout).minus(l);
    const s = settings.get(item.id);
    const { minStock, targetStock } = thresholds(s);
    const price = prices.get(item.id) ?? null;
    const valuationInput: ValuationInput = {
      baseline: base !== null ? { quantity: base, unitCost: countedCost.get(item.id) ?? null } : null,
      lots: lots.get(item.id) ?? [],
      lastPrice: price?.price ?? null,
    };
    const val = quantity === null ? null : valueStock(method, quantity, valuationInput);
    const theoretical = theo ? theoreticalRow(theo, item.id, quantity, lossReasons.get(item.id)) : null;
    const useTheo = basis === "theorique" && !!theoretical?.covered && theoretical.quantity !== null;
    const level = useTheo ? theoretical!.quantity : quantity;
    const status = statusOf(level, minStock);
    return {
      item,
      quantity,
      uncounted,
      baseline: inv && base ? { date: inv.countDate, quantity: base } : null,
      purchased: p,
      lost: l,
      transferredIn: tin,
      transferredOut: tout,
      price,
      valuationInput,
      value: val?.value ?? null,
      unitCost: val?.unitCost ?? null,
      method,
      minStock,
      targetStock,
      status,
      toOrder: level !== null && targetStock ? D.max(targetStock.minus(level), 0) : null,
      lastMovement: last.get(item.id) ?? null,
      lastInflow: lastInflow.get(item.id) ?? null,
      overstockDays: s?.overstockDays ?? null,
      theoretical,
      levelSource: useTheo ? ("theorique" as const) : ("compte" as const),
      levelQuantity: level,
    };
  });
}

function thresholds(s: { minStock: string | null; targetStock: string | null } | undefined) {
  return {
    minStock: s?.minStock ? new D(s.minStock) : null,
    targetStock: s?.targetStock ? new D(s.targetStock) : null,
  };
}

function statusOf(level: D | null, minStock: D | null): StockStatus {
  if (level === null) return "inconnu";
  if (level.lte(0)) return "rupture";
  return minStock && level.lt(minStock) ? "sous_minimum" : "ok";
}

/** Inventaire d'avant le changement d'unité du produit (fût passé au litre), déjà fait à la date demandée. */
function countedInOldUnit(inv: { validatedAt: Date | null; createdAt: Date }, convertedAt: Date | null, asOf: string) {
  return !!convertedAt && parisDay(convertedAt) <= asOf && (inv.validatedAt ?? inv.createdAt) < convertedAt;
}

type TheoWindow = {
  since: string | null;
  result: Awaited<ReturnType<typeof computeTheoreticalUnchecked>> | null;
  coverage: Figure;
};

/** Consommation théorique sur ]dernier inventaire ; asOf] (FIN-STOCK-005). Sans inventaire : aucune fenêtre (« Donnée manquante »). */
async function theoreticalSinceInventory(
  ctx: AccessContext,
  establishmentId: string,
  invDate: string | null,
  asOf: string,
  dbx: DB,
): Promise<TheoWindow> {
  if (!invDate) {
    return {
      since: null,
      result: null,
      coverage: await coverageFigure(
        ctx,
        null,
        { from: asOf, to: asOf },
        { warnings: ["Aucun inventaire validé : le stock théorique part d'un premier comptage."] },
        dbx,
      ),
    };
  }
  const from = addDays(invDate, 1);
  const result = await computeTheoreticalUnchecked(ctx, [establishmentId], from, asOf, dbx);
  return { since: invDate, result, coverage: await coverageFigure(ctx, result, { from, to: asOf }, {}, dbx) };
}

function theoreticalRow(
  w: TheoWindow,
  itemId: string,
  quantity: D | null,
  reasons: Set<string> | undefined,
): TheoreticalStock {
  const r = w.result?.theoretical;
  const covered = !!r?.coveredItems.has(itemId);
  const consumed = !r || r.byItem === null ? null : covered ? (r.byItem.get(itemId) ?? new D(0)) : new D(0);
  const tq = quantity !== null && consumed !== null ? quantity.minus(consumed) : null;
  const warnings: string[] = [];
  if (tq?.lt(0))
    warnings.push(
      "Consommation théorique supérieure au stock : vérifier les fiches, les portions ou les entrées non saisies.",
    );
  if (covered && reasons && COMP_LOSS_REASONS.some((c) => reasons.has(c)))
    warnings.push(
      "Des pertes « offert » ou « repas du personnel » existent sur ce produit : si ces offerts sont aussi en caisse, ils sont déduits deux fois (K-119).",
    );
  // Sans inventaire validé ou sans vente v2 : « Donnée manquante » (et non « non couvert », qui suppose des ventes mesurées).
  if (!w.result) warnings.push("Aucun inventaire validé : le stock théorique part d'un premier comptage.");
  else if (r!.byItem === null) warnings.push("Aucune vente importée depuis le dernier inventaire.");
  else if (!covered)
    warnings.push("Non couvert par les fiches : aucune fiche associée à un produit vendu n'utilise ce produit.");
  return {
    consumed,
    quantity: tq,
    covered,
    status: consumed === null ? "missing" : "estimated",
    reliability: consumed === null ? "none" : w.coverage.reliability,
    warnings,
    coverage: w.coverage,
    since: w.since,
  };
}
