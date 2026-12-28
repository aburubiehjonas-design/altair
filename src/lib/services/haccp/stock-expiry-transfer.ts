/**
 * Dates limites d'un produit envoyé dans un autre restaurant (C01-392). Le lot restait dans les dates limites du restaurant de
 * départ : là où le produit arrivait, sa DLC ne prévenait personne et un rappel de ce lot ne l'y retrouvait pas.
 * La date et le n° de lot suivent quand un seul lot peut avoir été envoyé ; sinon rien n'est deviné, l'écran demande de la noter.
 * Fonctions appelées par le transfert (droits et établissements déjà vérifiés) ; chaque lot créé ou clos est tracé au journal.
 */
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { groupBy } from "@/lib/cache/memo";
import { writeAudit } from "@/lib/services/core/audit";
import { closeForSettledLotsTx } from "@/lib/services/haccp/haccp-corrective";
import { closeReasonLabel, openLotsUnchecked, type ExpiryRow } from "@/lib/services/haccp/stock-expiry";

const L = schema.stockExpiryLots;
type Line = { itemId: string; quantity: D };
/** Ce que le transfert écrit au journal : ses lots, et les produits dont la date reste à noter à l'arrivée. */
export type TransferDates = { lots: string[]; toNote: string[] };
type Follow = Line & Pick<ExpiryRow["lot"], "kind" | "expiresOn" | "lotNumber">;

/**
 * Dates qui suivent les produits envoyés. `stock` : stock connu au départ, avant l'envoi. Un seul lot encore en stock, qui
 * explique tout ce stock : c'est lui qui part. Plusieurs lots, ou du stock sans date à côté : à noter. Fonction pure.
 */
export function datesToFollow(
  rows: readonly Pick<ExpiryRow, "lot" | "remaining">[],
  lines: readonly Line[],
  stock: ReadonlyMap<string, D | null>,
): { follow: Follow[]; toNote: string[] } {
  const live = groupBy(
    rows.filter((r) => !r.remaining?.isZero()),
    (r) => r.lot.itemId,
  );
  const out = { follow: [] as Follow[], toNote: [] as string[] };
  for (const line of lines) {
    const own = live.get(line.itemId) ?? [];
    if (!own.length) continue;
    const { kind, expiresOn, lotNumber } = own[0]!.lot;
    const dated = D.sum(...own.map((r) => r.remaining ?? r.lot.quantity));
    const known = stock.get(line.itemId) ?? null;
    const single = own.every(
      ({ lot }) => lot.kind === kind && lot.expiresOn === expiresOn && lot.lotNumber === lotNumber,
    );
    if (!single || line.quantity.gt(dated) || known?.gt(dated)) out.toNote.push(line.itemId);
    else out.follow.push({ ...line, kind, expiresOn, lotNumber });
  }
  return out;
}

/** À lire avant d'enregistrer le transfert, qui fait baisser le stock du départ. */
export async function planTransferDatesUnchecked(
  ctx: AccessContext,
  t: { from: string; date: string; lines: readonly Line[]; stock: ReadonlyMap<string, D | null> },
  dbx: DB,
) {
  const rows = await openLotsUnchecked(ctx, t.from, t.date, 0, dbx);
  return datesToFollow(
    rows.filter((r) => r.lot.receivedOn <= t.date),
    t.lines,
    t.stock,
  );
}

export async function insertTransferLotsUnchecked(
  tx: DB,
  ctx: AccessContext,
  t: { id: string; to: string; date: string },
  follow: readonly Follow[],
): Promise<string[]> {
  if (!follow.length) return [];
  const rows = await tx
    .insert(L)
    .values(
      follow.map((f) => ({
        organizationId: ctx.organizationId,
        establishmentId: t.to,
        itemId: f.itemId,
        kind: f.kind,
        expiresOn: f.expiresOn,
        receivedOn: t.date,
        quantity: f.quantity.toFixed(4),
        lotNumber: f.lotNumber,
        createdBy: ctx.userId,
      })),
    )
    .returning();
  for (const row of rows)
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.create",
      entityType: "stock_expiry_lot",
      entityId: row.id,
      after: { ...row, transferId: t.id },
    });
  return rows.map((r) => r.id);
}

/** Dates écrites au journal à l'enregistrement ; un transfert plus ancien n'en a pas. */
async function datesOf(ctx: AccessContext, transferId: string, dbx: Pick<DB, "select">): Promise<TransferDates> {
  const J = schema.auditLog;
  const [row] = await dbx
    .select({ after: J.after })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        eq(J.entityType, "stock_transfer"),
        eq(J.entityId, transferId),
        eq(J.action, "stock_transfer.create"),
      ),
    )
    .orderBy(desc(J.createdAt))
    .limit(1);
  return (row?.after as { dates?: TransferDates } | null)?.dates ?? { lots: [], toNote: [] };
}

/** Transfert annulé : les lots qu'il avait créés, encore ouverts, sont clos « saisie erronée ». */
export async function closeTransferLotsUnchecked(tx: DB, ctx: AccessContext, transferId: string) {
  const { lots } = await datesOf(ctx, transferId, tx);
  if (!lots.length) return;
  const closed = await tx
    .update(L)
    .set({ closedReason: "erreur", closedAt: new Date(), closedBy: ctx.userId })
    .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.id, lots), isNull(L.closedAt)))
    .returning({ id: L.id });
  if (!closed.length) return;
  await closeForSettledLotsTx(
    tx,
    ctx,
    closed.map((l) => l.id),
    `transfert annulé, ${closeReasonLabel("erreur").toLowerCase()}`,
  );
  for (const { id } of closed)
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.auto_close",
      entityType: "stock_expiry_lot",
      entityId: id,
      before: { closedAt: null },
      after: { reason: "erreur", transferId, source: "transfert_annule" },
    });
}

/** Pour la fiche du transfert : dates suivies à l'arrivée, et produits dont la date n'y est toujours pas notée. */
export async function transferDatesUnchecked(
  ctx: AccessContext,
  t: { id: string; toEstablishmentId: string; transferDate: string },
  dbx: DB,
) {
  const { lots, toNote } = await datesOf(ctx, t.id, dbx);
  if (!lots.length && !toNote.length) return { followed: [], toNote: [] };
  const own = and(eq(L.organizationId, ctx.organizationId), eq(L.establishmentId, t.toEstablishmentId));
  const [followed, noted] = await Promise.all([
    lots.length
      ? dbx
          .select({ itemId: L.itemId, kind: L.kind, expiresOn: L.expiresOn, lotNumber: L.lotNumber })
          .from(L)
          .where(and(own, inArray(L.id, lots), isNull(L.closedAt)))
      : [],
    toNote.length
      ? dbx
          .select({ itemId: L.itemId })
          .from(L)
          .where(and(own, inArray(L.itemId, toNote), gte(L.receivedOn, t.transferDate)))
      : [],
  ]);
  return { followed, toNote: toNote.filter((id) => !noted.some((n) => n.itemId === id)) };
}
