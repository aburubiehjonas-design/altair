import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { D, convertQuantity, resolveItemContent } from "@/lib/finance";
import { isCountUnit } from "@/lib/purchasing/count-units";
import { writeAudit } from "@/lib/services/core/audit";
import { SharedSettingError } from "@/lib/services/core/scope";
import { ProductError } from "@/lib/services/purchasing/products";

/**
 * « Compter en litres » (Jonas, 15/12/2026 : « il fallait mettre 90 litres pour 3 fûts ») : un produit compté au fût, au BIB,
 * au sac… dont la contenance est connue (saisie, ou lue dans le nom : « Fût bière 30L ») passe en L ou en kg, d'un geste.
 *
 * - fiche : unité de stock L (ou kg), conditionnement = la contenance (« Fût » de 30 L) : 3 fûts commandés = 90 L ;
 * - offres : un prix pour 1 fût devient le même prix pour 30 L (1,70 €/L pour 51 € le fût) ;
 * - commandes pas encore reçues : quantité × 30, prix ÷ 30, même montant.
 *
 * Une offre ou une ligne déjà au colis de 30 (le nombre de litres saisi comme nombre de fûts) était déjà juste en litres :
 * seul le nom de l'unité change, rien n'est multiplié deux fois. Les inventaires et réceptions passés gardent leur nombre.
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
  const I = schema.purchaseItems,
    O = schema.supplierOffers,
    L = schema.purchaseOrderLines,
    P = schema.purchaseOrders;
  return dbx.transaction(async (tx) => {
    // Produit tenu (C12-024) : deux clics au même instant multipliaient deux fois les quantités commandées.
    const [item] = await tx
      .select()
      .from(I)
      .where(and(eq(I.id, itemId), eq(I.organizationId, ctx.organizationId)))
      .for("update");
    if (!item) throw new ProductError("Produit introuvable.", { code: "introuvable" });
    const plan = contentUnitPlan(item);
    if (!plan) throw new ProductError("Indiquez d'abord la contenance du produit (ex. 1 fût = 30 L).");
    const [twin] = await tx
      .select({ archivedAt: I.archivedAt })
      .from(I)
      .where(
        and(eq(I.organizationId, ctx.organizationId), sql`lower(${I.name}) = lower(${item.name})`, eq(I.unit, plan.to)),
      );
    if (twin)
      throw new ProductError(
        `Un autre produit « ${item.name} » est déjà compté en ${plan.to}${twin.archivedAt ? " (archivé)" : ""} : renommez l'un des deux.`,
      );
    const f = new D(plan.factor);
    const label = item.packLabel ?? cap(plan.from);
    await tx
      .update(I)
      .set({
        unit: plan.to,
        packSize: f.toString(),
        packLabel: label,
        netQuantity: null,
        netUnit: null,
        updatedAt: new Date(),
      })
      .where(eq(I.id, item.id));
    const offers = await tx
      .select()
      .from(O)
      .where(and(eq(O.organizationId, ctx.organizationId), eq(O.itemId, item.id), isNull(O.archivedAt)));
    let offersDone = 0;
    for (const o of offers) {
      // Déjà au colis de 30 : la contenance était déjà en litres sous le nom « fût ».
      const already = o.orderPackSize !== null && new D(o.orderPackSize).eq(f);
      const content =
        o.contentUnit === plan.from && !already ? new D(o.contentQuantity).times(f) : new D(o.contentQuantity);
      await tx
        .update(O)
        .set({
          contentQuantity: content.toString(),
          contentUnit: plan.to,
          orderPackSize: f.toString(),
          packLabel: o.packLabel ?? label,
          updatedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .where(eq(O.id, o.id));
      offersDone++;
    }
    const open = await tx
      .select({ l: L, establishmentId: P.establishmentId })
      .from(L)
      .innerJoin(P, eq(P.id, L.orderId))
      .where(
        and(
          eq(L.organizationId, ctx.organizationId),
          eq(L.itemId, item.id),
          inArray(P.status, ["draft", "sent", "confirmed"]),
        ),
      );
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
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_item.content_unit",
      entityType: "purchase_item",
      entityId: item.id,
      before: { unit: item.unit, packSize: item.packSize },
      after: { unit: plan.to, packSize: plan.factor, offers: offersDone, openLines: linesDone },
    });
    return { ...plan, label, offers: offersDone, openLines: linesDone };
  });
}
