/**
 * Traçabilité d'un lot (v0.136) : à partir d'un n° de lot (ou d'un nom de produit), retrouve d'un coup le contrôle à réception,
 * les étiquettes photographiées et le lot à date limite du stock, pour répondre à un rappel produit sans fouiller.
 * Lecture seule ; droits HACCP (haccp.view) ; les données du stock affichées sont celles du lot (jamais de prix).
 */
import { and, desc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function searchLot(ctx: AccessContext, establishmentIds: string[], query: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  const q = query.trim().slice(0, 60);
  if (q.length < 2 || !establishmentIds.length) return { query: q, receptions: [], labels: [], lots: [] };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const RL = schema.receptionControlLines,
    RC = schema.receptionControls,
    TL = schema.traceLabels,
    L = schema.stockExpiryLots;
  const [receptions, labels, lots] = await Promise.all([
    dbx
      .select({
        line: RL,
        controlId: RC.id,
        receivedAt: RC.receivedAt,
        supplierName: RC.supplierName,
        decision: RC.decision,
        establishmentName: schema.establishments.name,
      })
      .from(RL)
      .innerJoin(RC, eq(RC.id, RL.controlId))
      .innerJoin(schema.establishments, eq(schema.establishments.id, RC.establishmentId))
      .where(
        and(
          eq(RC.organizationId, ctx.organizationId),
          inArray(RC.establishmentId, establishmentIds),
          isNull(RC.cancelledAt),
          or(ilike(RL.lotNumber, like(q)), ilike(RL.label, like(q))),
        ),
      )
      .orderBy(desc(RC.receivedAt))
      .limit(100),
    dbx
      .select({
        id: TL.id,
        takenAt: TL.takenAt,
        productLabel: TL.productLabel,
        brand: TL.brand,
        lotNumber: TL.lotNumber,
        dlc: TL.dlc,
        usage: TL.usage,
        supplierName: TL.supplierName,
        hasPhoto: TL.photoSize,
        establishmentName: schema.establishments.name,
      })
      .from(TL)
      .innerJoin(schema.establishments, eq(schema.establishments.id, TL.establishmentId))
      .where(
        and(
          eq(TL.organizationId, ctx.organizationId),
          inArray(TL.establishmentId, establishmentIds),
          isNull(TL.cancelledAt),
          or(ilike(TL.lotNumber, like(q)), ilike(TL.productLabel, like(q))),
        ),
      )
      .orderBy(desc(TL.takenAt))
      .limit(100),
    dbx
      .select({
        id: L.id,
        item: schema.purchaseItems.name,
        kind: L.kind,
        expiresOn: L.expiresOn,
        receivedOn: L.receivedOn,
        lotNumber: L.lotNumber,
        closedReason: L.closedReason,
        establishmentName: schema.establishments.name,
      })
      .from(L)
      .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
      .innerJoin(schema.establishments, eq(schema.establishments.id, L.establishmentId))
      .where(
        and(
          eq(L.organizationId, ctx.organizationId),
          inArray(L.establishmentId, establishmentIds),
          or(ilike(L.lotNumber, like(q)), ilike(schema.purchaseItems.name, like(q))),
        ),
      )
      .orderBy(desc(L.receivedOn))
      .limit(100),
  ]);
  return { query: q, receptions, labels, lots };
}
