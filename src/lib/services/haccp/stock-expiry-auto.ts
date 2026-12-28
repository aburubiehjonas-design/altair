/**
 * Clôture automatique des lots à date limite (aucune saisie en plus) :
 * - une perte « péremption » déclarée clôt les lots déjà périmés du produit à la date de la perte, du plus ancien au plus
 *   récent, à hauteur de la quantité jetée ; l'annulation de la perte les rouvre ;
 * - un inventaire validé clôt « écoulé » les lots que le stock compté ne couvre plus (premier entré, premier sorti).
 * Fonctions appelées dans la transaction de l'écriture d'origine (droits, établissement et organisation déjà vérifiés).
 * Chaque clôture ou réouverture est tracée au journal d'audit. Ce module n'importe que le registre des écarts (pas de cycle).
 */
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { unitsBeforeChangeUnchecked } from "@/lib/services/purchasing/purchases-commun";
import { closeForSettledLotsTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";

/**
 * Lots reçus avant que leur produit passe au litre ou au kilo, remis dans l'unité actuelle : « 3 fûts » valait 3 L dans la
 * répartition du stock et dans la perte proposée (CMD-330). Un lot reçu au colis de 30 était déjà en litres.
 */
export async function lotsInCurrentUnitUnchecked<
  T extends { itemId: string; quantity: string; createdAt: Date; orderLineId: string | null },
>(organizationId: string, lots: T[], dbx: Pick<DB, "select">): Promise<T[]> {
  const past = await unitsBeforeChangeUnchecked(organizationId, [...new Set(lots.map((l) => l.itemId))], dbx as DB);
  const old = lots.filter((l) => past.has(l.itemId) && l.createdAt < past.get(l.itemId)!.at);
  if (!old.length) return lots;
  const L = schema.purchaseOrderLines;
  const lineIds = old.flatMap((l) => (l.orderLineId ? [l.orderLineId] : []));
  const packs = new Map(
    lineIds.length
      ? (
          await dbx
            .select({ id: L.id, pack: L.packSize })
            .from(L)
            .where(and(eq(L.organizationId, organizationId), inArray(L.id, lineIds)))
        ).map((r) => [r.id, r.pack])
      : [],
  );
  const moved = new Set(old);
  return lots.map((l) => {
    if (!moved.has(l)) return l;
    const { factor } = past.get(l.itemId)!;
    const pack = l.orderLineId ? packs.get(l.orderLineId) : null;
    return pack && new D(pack).eq(factor) ? l : { ...l, quantity: new D(l.quantity).times(factor).toFixed(4) };
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Lot = typeof schema.stockExpiryLots.$inferSelect;

/**
 * Répartit le stock d'un produit sur ses lots ouverts, du plus récent au plus ancien (premier entré, premier sorti) :
 * les lots les plus anciens sont réputés consommés en premier. Fonction pure.
 */
export function allocateFifo<T extends { receivedOn: string; quantity: string; createdAt?: Date }>(
  lots: readonly T[],
  stock: D | null,
): Map<T, D | null> {
  const out = new Map<T, D | null>();
  const sorted = [...lots].sort(
    (a, b) => b.receivedOn.localeCompare(a.receivedOn) || (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
  );
  let left = stock === null ? null : D.max(stock, 0);
  for (const l of sorted) {
    if (left === null) {
      out.set(l, null);
      continue;
    }
    const take = D.min(new D(l.quantity), left);
    out.set(l, take);
    left = left.minus(take);
  }
  return out;
}

/**
 * Lots qu'une perte « péremption » de `quantity` (unité de stock) déclarée le `lossDate` vient solder : seuls les lots déjà
 * périmés ce jour-là (date limite < date de la perte, ou égale pour une DLC) et reçus au plus tard ce jour-là, du plus ancien
 * au plus récent, tant que la quantité jetée n'est pas épuisée. Aucun lot périmé : rien n'est clos. Fonction pure.
 */
export function lotsSettledByLoss<
  T extends { kind: string; expiresOn: string; receivedOn: string; quantity: string; createdAt?: Date },
>(lots: readonly T[], quantity: D, lossDate: string): T[] {
  const expired = lots
    .filter(
      (l) => l.receivedOn <= lossDate && (l.expiresOn < lossDate || (l.kind === "dlc" && l.expiresOn === lossDate)),
    )
    .sort(
      (a, b) =>
        a.expiresOn.localeCompare(b.expiresOn) ||
        a.receivedOn.localeCompare(b.receivedOn) ||
        (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
    );
  const out: T[] = [];
  let left = quantity;
  for (const l of expired) {
    if (left.lte(0)) break;
    out.push(l);
    left = left.minus(new D(l.quantity));
  }
  return out;
}

const nombre = (q: D) => q.toString().replace(".", ",");
/**
 * Motif écrit à la clôture de l'écart d'un lot soldé par une perte. Lot jeté en partie : le reste a pu être servi avant la
 * date, ou traîner au froid ; les deux quantités sont écrites, avec la vérification à faire (CA01-08). `lots` : dans l'ordre
 * de `lotsSettledByLoss`. Fonction pure.
 */
export function lossCloseReasons<T extends { quantity: string }>(lots: readonly T[], thrown: D, unit: string) {
  let left = thrown;
  return lots.map((lot) => {
    const size = new D(lot.quantity),
      part = D.min(left, size);
    left = left.minus(part);
    return {
      lot,
      why: part.lt(size)
        ? `jeté ${nombre(part)} ${unit} sur ${nombre(size)} ${unit} reçus, perte déclarée ; vérifier qu'il n'en reste pas`
        : "jeté, perte déclarée",
    };
  });
}

/** Perte « péremption » enregistrée : clôt les lots périmés qu'elle solde (motif « perte », lien vers la perte). */
export async function closeLotsForLossUnchecked(
  tx: Tx,
  ctx: AccessContext,
  loss: { id: string; establishmentId: string; itemId: string; lossDate: string; quantity: string },
) {
  const L = schema.stockExpiryLots;
  const open = await tx
    .select()
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.establishmentId, loss.establishmentId),
        eq(L.itemId, loss.itemId),
        isNull(L.closedAt),
      ),
    )
    .orderBy(asc(L.expiresOn))
    .for("update");
  const settled = lotsSettledByLoss(
    await lotsInCurrentUnitUnchecked(ctx.organizationId, open, tx),
    new D(loss.quantity),
    loss.lossDate,
  );
  if (!settled.length) return [];
  const ids = settled.map((l) => l.id);
  await tx
    .update(L)
    .set({ closedReason: "perte", closedAt: new Date(), closedBy: ctx.userId, lossId: loss.id })
    .where(and(inArray(L.id, ids), isNull(L.closedAt)));
  for (const l of settled) {
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.auto_close",
      entityType: "stock_expiry_lot",
      entityId: l.id,
      before: { closedAt: null },
      after: { reason: "perte", lossId: loss.id, source: "perte_peremption" },
    });
  }
  const I = schema.purchaseItems;
  const [item] = await tx
    .select({ unit: I.unit })
    .from(I)
    .where(and(eq(I.id, loss.itemId), eq(I.organizationId, ctx.organizationId)));
  for (const { lot, why } of lossCloseReasons(settled, new D(loss.quantity), item?.unit ?? ""))
    await closeForSettledLotsTx(tx, ctx, [lot.id], why);
  return ids;
}

/** Perte annulée : rouvre les lots qu'elle avait clos automatiquement, et l'écart « DLC dépassée » clos avec eux. */
export async function reopenLotsForLossUnchecked(tx: Tx, ctx: AccessContext, lossId: string) {
  const L = schema.stockExpiryLots;
  const rows = await tx
    .update(L)
    .set({ closedReason: null, closedAt: null, closedBy: null, lossId: null })
    .where(and(eq(L.organizationId, ctx.organizationId), eq(L.lossId, lossId)))
    .returning({ id: L.id });
  const CA = schema.haccpCorrectiveActions;
  const gaps = rows.length
    ? await tx
        .select()
        .from(CA)
        .where(
          and(
            eq(CA.organizationId, ctx.organizationId),
            eq(CA.source, "date_limite"),
            inArray(
              CA.sourceId,
              rows.map((r) => r.id),
            ),
          ),
        )
    : [];
  for (const g of gaps) {
    // Un écart clos ne se rouvre pas (registre en ajout seul) : un nouveau prend la suite, un seul par perte annulée.
    if (gaps.some((x) => x.sourceId === g.sourceId && (!x.closedAt || x.createdAt > g.createdAt))) continue;
    await openCorrectiveActionTx(tx, {
      organizationId: ctx.organizationId,
      establishmentId: g.establishmentId,
      source: "date_limite",
      sourceId: g.sourceId,
      dedupKey: `date_limite:${g.sourceId}:${lossId}`,
      title: g.title,
      detail: `La perte déclarée pour ce lot a été annulée. ${g.detail ?? ""}`.trim(),
      createdBy: ctx.userId,
    });
  }
  for (const r of rows) {
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.reopen",
      entityType: "stock_expiry_lot",
      entityId: r.id,
      before: { reason: "perte", lossId },
      after: { closedAt: null, source: "perte_annulee" },
    });
  }
  return rows.map((r) => r.id);
}

/**
 * Inventaire validé : pour chaque produit compté, le stock compté est réparti sur les lots ouverts reçus au plus tard le jour
 * du comptage (premier entré, premier sorti) ; un lot qui ne reçoit plus rien est clos « écoulé ». Un produit non compté
 * dans cet inventaire n'est pas touché.
 */
export async function closeConsumedLotsUnchecked(
  tx: Tx,
  ctx: AccessContext,
  inv: { id: string; establishmentId: string; countDate: string },
  counted: ReadonlyMap<string, string>,
) {
  if (!counted.size) return [];
  const L = schema.stockExpiryLots;
  const open: Lot[] = await tx
    .select()
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.establishmentId, inv.establishmentId),
        isNull(L.closedAt),
        lte(L.receivedOn, inv.countDate),
        inArray(L.itemId, [...counted.keys()]),
      ),
    )
    .for("update");
  const groups = new Map<string, Lot[]>();
  for (const l of await lotsInCurrentUnitUnchecked(ctx.organizationId, open, tx))
    groups.set(l.itemId, [...(groups.get(l.itemId) ?? []), l]);
  const consumed: Lot[] = [];
  for (const [itemId, lots] of groups)
    for (const [l, r] of allocateFifo(lots, new D(counted.get(itemId)!)))
      if (r !== null && r.isZero()) consumed.push(l);
  if (!consumed.length) return [];
  const ids = consumed.map((l) => l.id);
  await tx
    .update(L)
    .set({ closedReason: "ecoule", closedAt: new Date(), closedBy: ctx.userId })
    .where(and(inArray(L.id, ids), isNull(L.closedAt)));
  for (const l of consumed) {
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.auto_close",
      entityType: "stock_expiry_lot",
      entityId: l.id,
      before: { closedAt: null },
      after: { reason: "ecoule", inventoryId: inv.id, source: "inventaire_valide" },
    });
  }
  return ids;
}
