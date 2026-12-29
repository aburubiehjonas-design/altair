import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { D, convertQuantity, resolveItemContent } from "@/lib/finance";
import { isCountUnit } from "@/lib/purchasing/count-units";
import { writeAudit } from "@/lib/services/core/audit";
import { SharedSettingError } from "@/lib/services/core/scope";
import { moveRecipeDosesUnchecked } from "./recipe-doses";
import { ProductError } from "@/lib/services/purchasing/products-commun";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { parisToday } from "@/lib/services/purchasing/stock-commun";
import { orderPack } from "@/lib/purchasing/pack-count";

/** Une autre fiche porte déjà ce nom dans la nouvelle unité. */
export class SameProductInUnitError extends ProductError {}

/**
 * « Compter en litres » (Jonas, 15/12/2026 : « il fallait mettre 90 litres pour 3 fûts ») : un produit compté au fût, au BIB,
 * au sac… dont la contenance est connue (saisie, ou lue dans le nom : « Fût bière 30L ») passe en L ou en kg, d'un geste.
 *
 * - fiche : unité de stock L (ou kg), conditionnement = la contenance (« Fût » de 30 L) : 3 fûts commandés = 90 L ;
 * - offres : un prix pour 1 fût devient le même prix pour 30 L (1,70 €/L pour 51 € le fût) ;
 * - commandes pas encore reçues et demandes de prix en cours : quantité × 30, prix ÷ 30, même montant ;
 * - prix de la fiche (÷ 30, daté du jour), seuils de stock et lignes de fiches techniques (× 30), prix passés des offres (C03-077).
 *
 * Une offre ou une ligne déjà au colis de 30 (le nombre de litres saisi comme nombre de fûts) était déjà juste en litres :
 * seul le nom de l'unité change, rien n'est multiplié deux fois. Les inventaires, factures et réceptions passés gardent leur nombre :
 * ce sont des pièces figées. `unitConvertedAt` empêche de les relire dans la nouvelle unité (stock « à recompter », prix converti).
 */
export interface ContentUnitPlan {
  from: string;
  to: "L" | "kg";
  factor: string;
}

export function contentUnitPlan(item: {
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
}): ContentUnitPlan | null {
  if (!isCountUnit(item.unit)) return null;
  const c = resolveItemContent(item);
  if (!c) return null;
  const to = c.unit === "L" || c.unit === "cl" || c.unit === "ml" ? "L" : "kg";
  const factor = convertQuantity(c.quantity, c.unit, to);
  return factor.gt(0) ? { from: item.unit, to, factor: factor.toString() } : null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export async function convertItemToContentUnit(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  if (!z.uuid().safeParse(itemId).success) throw new ProductError("Produit introuvable.", { code: "introuvable" });
  const I = schema.purchaseItems,
    O = schema.supplierOffers,
    H = schema.supplierOfferPrices,
    L = schema.purchaseOrderLines,
    P = schema.purchaseOrders,
    S = schema.itemStockSettings;
  const org = ctx.organizationId;
  return dbx.transaction(async (tx) => {
    // Fiche tenue pendant la conversion : un double appui ne multiplie pas deux fois.
    const [item] = await tx
      .select()
      .from(I)
      .where(and(eq(I.id, itemId), eq(I.organizationId, org)))
      .for("update");
    if (!item) throw new ProductError("Produit introuvable.", { code: "introuvable" });
    const plan = contentUnitPlan(item);
    if (!plan) throw new ProductError("Indiquez d'abord la contenance du produit (ex. 1 fût = 30 L).");
    // Le même produit existe déjà en litres (même archivé) : deux fiches ne peuvent pas porter le même nom et la même unité.
    const [twin] = await tx
      .select({ id: I.id })
      .from(I)
      .where(and(eq(I.organizationId, org), eq(I.unit, plan.to), sql`lower(${I.name}) = lower(${item.name})`))
      .limit(1);
    if (twin) throw new SameProductInUnitError(`« ${item.name} » existe déjà en ${plan.to}.`);
    const f = new D(plan.factor);
    const label = item.packLabel ?? cap(plan.from);
    /** Colis exprimé dans la nouvelle unité : carton de 6 bouteilles de 75 cl = 4,5 L, 1 fût = 30 L, « colis de 30 » = déjà des litres. */
    const newPack = (size: string | null) => (size !== null && new D(size).eq(f) ? f : f.times(size ?? 1));

    const [ests, today] = [
      await tx
        .select({ id: schema.establishments.id })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, org)),
      parisToday(),
    ];
    const last = (
      await lastPricesUnchecked(
        ctx,
        ests.map((e) => e.id),
        today,
        [item.id],
        tx as unknown as DB,
        { preferNewerCatalog: true, excludeTransfers: true },
      )
    ).get(item.id);
    const oldPrice = last?.price ?? item.catalogPriceHt;
    const newPrice = oldPrice === null ? null : new D(oldPrice).div(f).toDecimalPlaces(6).toString();
    await tx
      .update(I)
      .set({
        unit: plan.to,
        packSize: newPack(orderPack(item).size).toString(),
        packLabel: label,
        netQuantity: null,
        netUnit: null,
        ...(newPrice === null ? {} : { catalogPriceHt: newPrice, catalogPriceDate: today }),
        unitConvertedAt: sql`now()`,
        updatedAt: new Date(),
      })
      .where(eq(I.id, item.id));
    if (newPrice !== null)
      await tx.insert(schema.catalogPriceChanges).values({
        organizationId: org,
        itemId: item.id,
        supplierId: last?.supplierId ?? item.defaultSupplierId,
        oldPriceHt: null,
        newPriceHt: newPrice,
        effectiveDate: today,
        source: "manual",
        createdBy: ctx.userId,
      });

    // Offres, archivées comprises : une offre rétablie plus tard doit rester juste.
    const offers = await tx
      .select()
      .from(O)
      .where(and(eq(O.organizationId, org), eq(O.itemId, item.id)));
    /** Contenu d'une offre dans la nouvelle unité ; null : unité sans rapport, laissée telle quelle. */
    const content = (quantity: string, unit: string, already: boolean) => {
      if (unit === plan.from) return already ? new D(quantity) : new D(quantity).times(f);
      try {
        return convertQuantity(quantity, unit, plan.to);
      } catch {
        return null;
      }
    };
    for (const o of offers) {
      // Déjà au colis de 30 : la contenance était déjà en litres sous le nom « fût ».
      const already = o.orderPackSize !== null && new D(o.orderPackSize).eq(f);
      const c = content(o.contentQuantity, o.contentUnit, already);
      const pack = orderPack(item, { packSize: o.orderPackSize, packLabel: o.packLabel });
      await tx
        .update(O)
        .set({
          ...(c ? { contentQuantity: c.toString(), contentUnit: plan.to } : {}),
          orderPackSize: newPack(pack.size).toString(),
          packLabel: o.packLabel ?? label,
          updatedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .where(eq(O.id, o.id));
      const past = await tx
        .select({ id: H.id, quantity: H.contentQuantity, unit: H.contentUnit })
        .from(H)
        .where(and(eq(H.organizationId, org), eq(H.offerId, o.id)));
      for (const h of past) {
        const q = content(h.quantity, h.unit, already);
        if (q) await tx.update(H).set({ contentQuantity: q.toString(), contentUnit: plan.to }).where(eq(H.id, h.id));
      }
    }

    const open = await tx
      .select({ l: L, establishmentId: P.establishmentId })
      .from(L)
      .innerJoin(P, eq(P.id, L.orderId))
      .where(and(eq(L.organizationId, org), eq(L.itemId, item.id), inArray(P.status, ["draft", "sent", "confirmed"])));
    // Quantités réécrites dans des commandes : jamais dans celles d'un restaurant que la personne ne gère pas (C13-023).
    if (open.some((o) => !canAccessEstablishment(ctx, o.establishmentId)))
      throw new SharedSettingError(
        "Ce produit est dans une commande en cours d'un autre établissement : demandez à un responsable de tous les établissements.",
      );
    let linesDone = 0;
    for (const { l } of open) {
      const already = l.packSize !== null && new D(l.packSize).eq(f);
      if (already) {
        await tx
          .update(L)
          .set({ packLabel: l.packLabel ?? label })
          .where(eq(L.id, l.id));
        continue;
      }
      const packs = l.packs ?? new D(l.quantity).div(new D(l.packSize ?? "1")).toString();
      await tx
        .update(L)
        .set({
          quantity: new D(l.quantity).times(f).toString(),
          unitPriceHt: new D(l.unitPriceHt).div(f).toDecimalPlaces(6).toString(),
          packs,
          packSize: new D(l.packSize ?? "1").times(f).toString(),
          packLabel: l.packLabel ?? label,
        })
        .where(eq(L.id, l.id));
      linesDone++;
    }

    // Demandes de prix en cours : attribuées après la conversion, « 2 fûts à 51 € » devenaient 30 L à 51 € le litre, et
    // l'offre du fournisseur gardait ce prix. Mêmes calculs que pour une commande ouverte, réponses déjà reçues comprises.
    const Q = schema.priceRequestLines,
      A = schema.priceRequestOffers,
      R = schema.priceRequests;
    const asked = await tx
      .select({ l: Q, establishmentId: R.establishmentId })
      .from(Q)
      .innerJoin(R, eq(R.id, Q.requestId))
      .where(
        and(
          eq(Q.organizationId, org),
          eq(Q.itemId, item.id),
          eq(Q.unit, item.unit),
          inArray(R.status, ["brouillon", "envoyee"]),
        ),
      )
      .for("update");
    if (asked.some((x) => !canAccessEstablishment(ctx, x.establishmentId)))
      throw new SharedSettingError(
        "Un autre établissement attend des prix pour ce produit : demandez à un responsable de tous les établissements.",
      );
    for (const { l } of asked) {
      const already = l.packSize !== null && new D(l.packSize).eq(f);
      await tx
        .update(Q)
        .set({ unit: plan.to, packSize: newPack(l.packSize).toString(), packLabel: l.packLabel ?? label })
        .where(eq(Q.id, l.id));
      if (!already)
        await tx
          .update(A)
          .set({ unitPriceHt: sql`round(${A.unitPriceHt} / ${f.toString()}::numeric, 6)` })
          .where(and(eq(A.organizationId, org), eq(A.lineId, l.id)));
    }

    // Même règle pour les seuils de stock réglés par un autre restaurant.
    const thresholds = await tx
      .select({ establishmentId: S.establishmentId })
      .from(S)
      .where(and(eq(S.organizationId, org), eq(S.itemId, item.id)));
    if (thresholds.some((t) => !canAccessEstablishment(ctx, t.establishmentId)))
      throw new SharedSettingError(
        "Un autre établissement a réglé des seuils de stock pour ce produit : demandez à un responsable de tous les établissements.",
      );
    // Seuils de stock : « au moins 2 fûts » devient « au moins 60 L », jamais « 2 L ».
    const times = (col: typeof S.minStock | typeof S.targetStock) => sql`round(${col} * ${f.toString()}::numeric, 4)`;
    await tx
      .update(S)
      .set({ minStock: times(S.minStock), targetStock: times(S.targetStock), updatedAt: new Date() })
      .where(and(eq(S.organizationId, org), eq(S.itemId, item.id)));

    // Comptages pas encore validés : « 4 fûts » serait relu « 4 L » à la validation (appli Commande, tour 53).
    const C = schema.inventoryLines,
      V = schema.inventories;
    const counts = await tx
      .select({ id: C.id, establishmentId: V.establishmentId })
      .from(C)
      .innerJoin(V, eq(V.id, C.inventoryId))
      .where(and(eq(C.organizationId, org), eq(C.itemId, item.id), eq(V.status, "draft")));
    if (counts.some((x) => !canAccessEstablishment(ctx, x.establishmentId)))
      throw new SharedSettingError(
        "Un autre établissement est en train de compter ce produit : demandez à un responsable de tous les établissements.",
      );
    if (counts.length)
      await tx
        .update(C)
        .set({ quantity: sql`round(${C.quantity} * ${f.toString()}::numeric, 4)` })
        .where(
          inArray(
            C.id,
            counts.map((c) => c.id),
          ),
        );

    // Fiches techniques dosées « 1 bouteille » : l'unité n'existe plus sur le produit, le coût devenait inconnu.
    const doses = await moveRecipeDosesUnchecked(tx, org, item.id, plan.from, plan.to, (q) =>
      new D(q).times(f).toDecimalPlaces(4).toString(),
    );

    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "purchase_item.content_unit",
      entityType: "purchase_item",
      entityId: item.id,
      before: { unit: item.unit, packSize: item.packSize, price: oldPrice },
      after: {
        unit: plan.to,
        factor: plan.factor,
        price: newPrice,
        offers: offers.length,
        openLines: linesDone,
        priceRequestLines: asked.length,
        recipeLines: doses,
        draftCounts: counts.length,
      },
    });
    return { ...plan, label, offers: offers.length, openLines: linesDone };
  });
}
