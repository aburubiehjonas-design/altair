/**
 * Transferts de stock entre établissements de la même organisation (FIN-STOCK-008, ADR-091).
 * Mouvement figé : sortie de A, entrée dans B, même date, valorisé au coût de sortie de la méthode de l'organisation dans A.
 * Annulable avec un motif, jamais modifié. Le responsable doit avoir accès aux DEUX établissements pour créer ou annuler.
 */
import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { rangerParNom } from "@/lib/format/ordre";
import { unitWhenSaved } from "@/lib/services/purchasing/purchases-commun";
import { aLieu, deLieu } from "@/lib/format/lieu";
import { unitCount } from "@/lib/format/quantite";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, addDays, compatibleUnits, convertQuantity, exitUnitCost, type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { transferValuesByCategoryUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import {
  closeTransferLotsUnchecked,
  insertTransferLotsUnchecked,
  planTransferDatesUnchecked,
  transferDatesUnchecked,
} from "@/lib/services/haccp/stock-expiry-transfer";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError, isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class StockTransferError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const inScope = (ctx: AccessContext, id: string) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id);
const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Date du dernier inventaire validé d'un établissement (null s'il n'y en a pas). */
async function lastValidatedCountDate(
  ctx: AccessContext,
  establishmentId: string,
  dbx: Pick<DB, "select">,
): Promise<string | null> {
  const [r] = await dbx
    .select({ last: sql<string | null>`max(${schema.inventories.countDate})::text` })
    .from(schema.inventories)
    .where(
      and(
        eq(schema.inventories.organizationId, ctx.organizationId),
        eq(schema.inventories.establishmentId, establishmentId),
        eq(schema.inventories.status, "validated"),
      ),
    );
  return r?.last ?? null;
}

/**
 * K-123 (v0.99) : un transfert ne peut pas être daté du jour ou d'avant le dernier inventaire validé de l'établissement
 * de départ ou d'arrivée (il modifierait la consommation et l'écart théorique / réel déjà calculés). FIN-STOCK-008.
 */
async function assertAfterValidatedInventories(
  ctx: AccessContext,
  ests: { id: string; name: string }[],
  transferDate: string,
  dbx: Pick<DB, "select">,
) {
  for (const est of ests) {
    const last = await lastValidatedCountDate(ctx, est.id, dbx);
    if (last && transferDate <= last) {
      throw new StockTransferError(
        `Un inventaire ${deLieu(est.name)} a déjà été validé le ${frDate(last)} : un transfert ne peut pas être daté de ce jour ou d'avant (il modifierait la consommation et l'écart déjà calculés). Datez-le au plus tôt le ${frDate(addDays(last, 1))}.`,
      );
    }
  }
}

export const transferSchema = z.object({
  fromEstablishmentId: z.string().uuid("Établissement de départ obligatoire"),
  toEstablishmentId: z.string().uuid("Établissement d'arrivée obligatoire"),
  transferDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  comment: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Confirmer un transfert supérieur au stock connu (ou sans stock connu). */
  allowBeyondStock: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid("Produit invalide"),
        quantity: z
          .string()
          .trim()
          .transform((v) => typedNumber(v, ""))
          .refine(pasTropGrand, tropGrand("Quantité"))
          .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Quantité invalide (ex. 2,5)"),
        unit: z.string().trim().min(1, "Unité obligatoire"),
      }),
    )
    .min(1, "Ajoutez au moins un produit")
    .max(200, "200 lignes au maximum"),
});
export type TransferInput = z.input<typeof transferSchema>;

/**
 * Enregistre un transfert. Un seul à la fois par établissement de départ : deux personnes qui transfèrent en même temps les
 * dernières bouteilles sont contrôlées l'une après l'autre, la deuxième voit le stock déjà sorti.
 */
export async function createTransfer(ctx: AccessContext, input: TransferInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const { fromEstablishmentId } = transferSchema.parse(input);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`stock-transfer:${fromEstablishmentId}`}))`);
    return createTransferLocked(ctx, input, tx);
  });
}

async function createTransferLocked(ctx: AccessContext, input: TransferInput, dbx: DB) {
  assertPermission(ctx, "stock.manage");
  const data = transferSchema.parse(input);
  if (data.fromEstablishmentId === data.toEstablishmentId)
    throw new StockTransferError("Choisissez deux établissements différents.");
  // Double contrôle : les deux établissements appartiennent à l'organisation ET au périmètre de la personne.
  const from = await requireEstablishment(ctx, data.fromEstablishmentId, dbx);
  const to = await requireEstablishment(ctx, data.toEstablishmentId, dbx);
  if (data.transferDate > today()) throw new StockTransferError("La date du transfert ne peut pas être dans le futur.");
  await assertAfterValidatedInventories(ctx, [from, to], data.transferDate, dbx);
  for (const e of [from, to])
    await assertStockPeriodOpen(dbx, ctx.organizationId, e.id, data.transferDate, (m) => new StockTransferError(m));
  const ids = [...new Set(data.lines.map((l) => l.itemId))];
  if (ids.length !== data.lines.length) throw new StockTransferError("Un produit apparaît deux fois.");
  const items = new Map(
    (
      await dbx
        .select()
        .from(schema.purchaseItems)
        .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, ids)))
        // Tenus jusqu'à la fin du transfert : aucun ne change d'unité pendant l'enregistrement (C12-364).
        .orderBy(asc(schema.purchaseItems.id))
        .for("share")
    ).map((i) => [i.id, i]),
  );
  if (items.size !== ids.length) throw new StockTransferError("Produit introuvable.", { code: "introuvable" });
  // Archivé pendant la saisie : le nommer, sinon il fallait deviner lequel retirer.
  const gone = [...items.values()].find((i) => i.archivedAt);
  if (gone) throw new StockTransferError(`« ${gone.name} » est archivé : retirez-le du transfert, ou réactivez-le.`);
  const levels = new Map(
    (await stockLevels(ctx, from.id, { asOf: data.transferDate }, dbx)).map((r) => [r.item.id, r]),
  );
  // Transfert daté d'hier ou d'avant : ce qui est sorti depuis compte aussi, sinon le stock d'aujourd'hui passerait sous zéro.
  const now = today();
  const current =
    data.transferDate < now
      ? new Map((await stockLevels(ctx, from.id, { asOf: now }, dbx)).map((r) => [r.item.id, r.quantity]))
      : null;
  const method = await getValuationMethod(ctx, dbx);
  const lines = data.lines.map((l, i) => {
    const it = items.get(l.itemId)!;
    if (!compatibleUnits(it.unit).includes(l.unit))
      throw new StockTransferError(
        `Ligne ${i + 1} : « ${it.name} » est suivi en ${it.unit}, unité ${l.unit} impossible.`,
      );
    const quantity = convertQuantity(l.quantity, l.unit, it.unit).toDecimalPlaces(4, D.ROUND_HALF_UP);
    if (quantity.lte(0)) throw new StockTransferError(`Ligne ${i + 1} : quantité trop petite.`);
    const row = levels.get(it.id);
    const known = row?.quantity ?? null;
    if (!data.allowBeyondStock && (known === null || known.lt(quantity))) {
      throw new StockTransferError(
        known === null
          ? `« ${it.name} » : stock inconnu ${aLieu(from.name)} (${row?.uncounted ? "non compté au dernier inventaire" : "aucun inventaire validé"}). Cochez « dépasser le stock connu » pour confirmer.`
          : `« ${it.name} » : ${unitCount(quantity, it.unit)} demandés pour ${unitCount(known, it.unit)} en stock ${aLieu(from.name)}. Cochez « dépasser le stock connu » pour confirmer.`,
      );
    }
    const left = current?.get(it.id) ?? null;
    if (!data.allowBeyondStock && left !== null && left.lt(quantity))
      throw new StockTransferError(
        `« ${it.name} » : ${unitCount(quantity, it.unit)} demandés le ${frDate(data.transferDate)}, mais il n'en reste que ${unitCount(left, it.unit)} aujourd'hui ${aLieu(from.name)}. Cochez « dépasser le stock connu » pour confirmer.`,
      );
    const cost = row ? exitUnitCost(method, known, quantity, row.valuationInput) : null;
    if (cost === null)
      throw new StockTransferError(
        `« ${it.name} » : coût inconnu ${aLieu(from.name)}. Saisissez un achat ou un prix catalogue avant de transférer.`,
      );
    const unitCost = cost.toDecimalPlaces(6, D.ROUND_HALF_UP);
    return { item: it, quantity, unitCost, value: Money.of(quantity.times(unitCost)).round() };
  });
  const total = Money.sum(lines.map((l) => l.value));
  // La date limite et le n° de lot suivent le produit (C01-392).
  const dates = await planTransferDatesUnchecked(
    ctx,
    {
      from: from.id,
      date: data.transferDate,
      lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
      stock: new Map([...levels].map(([id, r]) => [id, r.levelQuantity])),
    },
    dbx,
  );
  const year = data.transferDate.slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ max }] = (await dbx
      .select({ max: sql<number>`coalesce(max(substring(${schema.stockTransfers.number} from 9)::int), 0)` })
      .from(schema.stockTransfers)
      .where(
        and(
          eq(schema.stockTransfers.organizationId, ctx.organizationId),
          sql`${schema.stockTransfers.number} like ${`TR-${year}-%`}`,
        ),
      )) as [{ max: number }];
    const number = `TR-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
    try {
      return await dbx.transaction(async (tx) => {
        // Relecture dans la transaction : réduit la course avec une validation d'inventaire simultanée (K-172).
        await assertAfterValidatedInventories(ctx, [from, to], data.transferDate, tx);
        const [row] = await tx
          .insert(schema.stockTransfers)
          .values({
            organizationId: ctx.organizationId,
            fromEstablishmentId: from.id,
            toEstablishmentId: to.id,
            number,
            transferDate: data.transferDate,
            comment: data.comment,
            totalValue: total.toFixed(),
            createdBy: ctx.userId,
          })
          .returning();
        await tx.insert(schema.stockTransferLines).values(
          lines.map((l) => ({
            organizationId: ctx.organizationId,
            transferId: row!.id,
            itemId: l.item.id,
            quantity: l.quantity.toFixed(4),
            unitCost: l.unitCost.toFixed(6),
            value: l.value.toFixed(),
          })),
        );
        const lots = await insertTransferLotsUnchecked(
          tx,
          ctx,
          { id: row!.id, to: to.id, date: data.transferDate },
          dates.follow,
        );
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "stock_transfer.create",
          entityType: "stock_transfer",
          entityId: row!.id,
          after: {
            number,
            transferDate: data.transferDate,
            from: { id: from.id, name: from.name },
            to: { id: to.id, name: to.name },
            method,
            totalValue: total.toFixed(),
            dates: { lots, toNote: dates.toNote },
            lines: lines.map((l) => ({
              itemId: l.item.id,
              quantity: l.quantity.toFixed(4),
              unitCost: l.unitCost.toFixed(6),
              value: l.value.toFixed(),
            })),
          },
        });
        return row!;
      });
    } catch (e) {
      if (!isDuplicate(e, "stock_transfers_number_uq")) throw e;
    }
  }
  throw new StockTransferError("Numérotation impossible, réessayez.");
}

async function loadTransfer(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [t] = await dbx
    .select()
    .from(schema.stockTransfers)
    .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, ctx.organizationId)));
  return t ?? null;
}

/**
 * Annulation avec motif : les deux établissements doivent être dans le périmètre. Rend les restaurants dont un inventaire validé
 * depuis compte déjà ce jour-là : leur stock ne change pas, l'écran le dit (C03-313).
 */
export async function cancelTransfer(
  ctx: AccessContext,
  id: string,
  reason: string,
  dbx: DB = defaultDb,
): Promise<{ counted: string[] }> {
  assertPermission(ctx, "stock.manage");
  const t = await loadTransfer(ctx, id, dbx);
  if (!t) throw new StockTransferError("Transfert introuvable.", { code: "introuvable" });
  const sides = [
    await requireEstablishment(ctx, t.fromEstablishmentId, dbx),
    await requireEstablishment(ctx, t.toEstablishmentId, dbx),
  ];
  for (const e of [t.fromEstablishmentId, t.toEstablishmentId])
    await assertStockPeriodOpen(dbx, ctx.organizationId, e, t.transferDate, (m) => new StockTransferError(m));
  const why = motifSaisi(reason);
  if (why.length < 3) throw new StockTransferError("Indiquez le motif de l'annulation.");
  if (t.cancelledAt) throw new StockTransferError("Transfert déjà annulé.");
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(schema.stockTransfers)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(
        and(
          eq(schema.stockTransfers.id, id),
          eq(schema.stockTransfers.organizationId, ctx.organizationId),
          isNull(schema.stockTransfers.cancelledAt),
        ),
      )
      .returning({ id: schema.stockTransfers.id });
    if (!done.length) throw new StockTransferError("Transfert déjà annulé.");
    await closeTransferLotsUnchecked(tx, ctx, id);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock_transfer.cancel",
      entityType: "stock_transfer",
      entityId: id,
      before: { number: t.number, totalValue: t.totalValue },
      after: { reason: why },
    });
  });
  const counted: string[] = [];
  for (const e of sides) if (await countCovering(ctx, e.id, t.transferDate, dbx)) counted.push(e.name);
  return { counted };
}

/** Transferts dont l'établissement de départ OU d'arrivée est dans la liste (et dans le périmètre). */
export async function listTransfers(
  ctx: AccessContext,
  establishmentIds: string[],
  period?: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  const scope = establishmentIds.filter((id) => inScope(ctx, id));
  if (!scope.length) return [];
  const src = alias(schema.establishments, "tr_from"),
    dst = alias(schema.establishments, "tr_to");
  return dbx
    .select({
      transfer: schema.stockTransfers,
      fromName: src.name,
      toName: dst.name,
      lines: sql<number>`(select count(*)::int from stock_transfer_lines l where l.transfer_id = ${schema.stockTransfers.id})`,
    })
    .from(schema.stockTransfers)
    .innerJoin(src, eq(src.id, schema.stockTransfers.fromEstablishmentId))
    .innerJoin(dst, eq(dst.id, schema.stockTransfers.toEstablishmentId))
    .where(
      and(
        eq(schema.stockTransfers.organizationId, ctx.organizationId),
        or(
          inArray(schema.stockTransfers.fromEstablishmentId, scope),
          inArray(schema.stockTransfers.toEstablishmentId, scope),
        ),
        period ? gte(schema.stockTransfers.transferDate, period.from) : undefined,
        period ? lte(schema.stockTransfers.transferDate, period.to) : undefined,
      ),
    )
    .orderBy(desc(schema.stockTransfers.transferDate), desc(schema.stockTransfers.createdAt));
}

/** Détail lisible si l'un des deux établissements est dans le périmètre ; annulable seulement si les deux le sont. */
export async function getTransfer(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const t = await loadTransfer(ctx, id, dbx);
  if (!t) return null;
  if (!inScope(ctx, t.fromEstablishmentId) && !inScope(ctx, t.toEstablishmentId))
    throw new PermissionDeniedError("establishment");
  const [from] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, t.fromEstablishmentId));
  const [to] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, t.toEstablishmentId));
  const [author] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, t.createdBy));
  const lines = await dbx
    .select({
      line: schema.stockTransferLines,
      name: schema.purchaseItems.name,
      unit: unitWhenSaved(schema.stockTransferLines.createdAt),
      category: schema.purchaseItems.category,
    })
    .from(schema.stockTransferLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.stockTransferLines.itemId))
    .where(
      and(
        eq(schema.stockTransferLines.transferId, id),
        eq(schema.stockTransferLines.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.purchaseItems.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  const canCancel =
    !t.cancelledAt &&
    hasPermission(ctx, "stock.manage") &&
    inScope(ctx, t.fromEstablishmentId) &&
    inScope(ctx, t.toEstablishmentId);
  return {
    transfer: t,
    fromName: from?.name ?? "",
    toName: to?.name ?? "",
    authorName: author?.name ?? null,
    lines,
    canCancel,
    dates:
      t.cancelledAt || !inScope(ctx, t.toEstablishmentId)
        ? { followed: [], toNote: [] }
        : await transferDatesUnchecked(ctx, t, dbx),
  };
}

/** Valeurs signées des transferts par établissement et catégorie (coût des marchandises). Droit « finance.view » ou « stock.view ». */
export async function transferValuesByCategory(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "finance.view") && !hasPermission(ctx, "stock.view"))
    throw new PermissionDeniedError("finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return transferValuesByCategoryUnchecked(ctx, establishmentIds, period, dbx);
}
