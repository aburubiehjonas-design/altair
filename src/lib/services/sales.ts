import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { parseSalesCsv, type ImportIssue } from "@/lib/imports/sales-csv";
import type { Period } from "@/lib/finance";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export type ImportOutcome =
  | { ok: true; batchId: string; rows: number; totals: { ht: string; ttc: string; vat: string }; warnings: ImportIssue[] }
  | { ok: false; errors: ImportIssue[]; warnings: ImportIssue[] };

/**
 * Importe un fichier de ventes. Tout ou rien : une seule erreur bloque l'import
 * complet (transaction). Doublons détectés au niveau fichier (SHA-256) et ligne.
 */
export async function importSalesFile(
  ctx: AccessContext,
  input: { establishmentId: string; fileName: string; content: string; today: string },
  dbx: DB = defaultDb,
): Promise<ImportOutcome> {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const parsed = parseSalesCsv(input.content, { today: input.today });
  if (parsed.errors.length) return { ok: false, errors: parsed.errors.slice(0, 200), warnings: parsed.warnings };

  const [dupFile] = await dbx.select({ id: schema.salesImportBatches.id, at: schema.salesImportBatches.createdAt }).from(schema.salesImportBatches)
    .where(and(eq(schema.salesImportBatches.establishmentId, input.establishmentId), eq(schema.salesImportBatches.fileSha256, parsed.fileSha256)));
  if (dupFile) return { ok: false, errors: [{ line: 0, message: `Ce fichier a déjà été importé le ${dupFile.at.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}.` }], warnings: [] };

  const hashes = parsed.rows.map((r) => r.rowHash);
  const existing: { h: string }[] = [];
  for (let i = 0; i < hashes.length; i += 1000) {
    existing.push(...(await dbx.select({ h: schema.salesEntries.rowHash }).from(schema.salesEntries)
      .where(and(eq(schema.salesEntries.establishmentId, input.establishmentId), inArray(schema.salesEntries.rowHash, hashes.slice(i, i + 1000))))));
  }
  if (existing.length) {
    const set = new Set(existing.map((e) => e.h));
    const dupLines = parsed.rows.filter((r) => set.has(r.rowHash)).slice(0, 50);
    return { ok: false, errors: dupLines.map((r) => ({ line: r.line, message: `vente déjà importée (ticket ${r.ticketRef} du ${r.businessDate})` })), warnings: parsed.warnings };
  }

  const dates = parsed.rows.map((r) => r.businessDate).sort();
  const batchId = await dbx.transaction(async (tx) => {
    const [batch] = await tx.insert(schema.salesImportBatches).values({
      organizationId: ctx.organizationId, establishmentId: input.establishmentId, source: "csv_altair_v1",
      fileName: input.fileName.slice(0, 200), fileSha256: parsed.fileSha256, rowCount: parsed.rows.length,
      totalHt: parsed.totals.ht, totalTtc: parsed.totals.ttc, periodFrom: dates[0]!, periodTo: dates[dates.length - 1]!,
      status: "completed", importedBy: ctx.userId,
    }).returning({ id: schema.salesImportBatches.id });
    for (let i = 0; i < parsed.rows.length; i += 1000) {
      await tx.insert(schema.salesEntries).values(parsed.rows.slice(i, i + 1000).map((r) => ({
        organizationId: ctx.organizationId, establishmentId: input.establishmentId, batchId: batch!.id,
        businessDate: r.businessDate, ticketRef: r.ticketRef, category: r.category, amountHt: r.amountHt, vatRate: r.vatRate,
        vatAmount: r.vatAmount, amountTtc: r.amountTtc, covers: r.covers, paymentMethod: r.paymentMethod,
        dataStatus: "real_unvalidated" as const, rowHash: r.rowHash,
      })));
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "sales.import", entityType: "sales_import_batch", entityId: batch!.id,
      after: { fileName: input.fileName, rows: parsed.rows.length, totals: parsed.totals, sha256: parsed.fileSha256 } });
    return batch!.id;
  });
  return { ok: true, batchId, rows: parsed.rows.length, totals: parsed.totals, warnings: parsed.warnings };
}

export async function listSales(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  return dbx.select().from(schema.salesEntries).where(and(
    eq(schema.salesEntries.organizationId, ctx.organizationId),
    inArray(schema.salesEntries.establishmentId, establishmentIds),
    gte(schema.salesEntries.businessDate, period.from),
    lte(schema.salesEntries.businessDate, period.to),
  ));
}

export async function listImportBatches(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  return dbx.select({ b: schema.salesImportBatches, by: schema.users.displayName }).from(schema.salesImportBatches)
    .innerJoin(schema.users, eq(schema.users.id, schema.salesImportBatches.importedBy))
    .where(and(eq(schema.salesImportBatches.organizationId, ctx.organizationId), inArray(schema.salesImportBatches.establishmentId, establishmentIds)))
    .orderBy(desc(schema.salesImportBatches.createdAt)).limit(50);
}

export class SalesError extends Error {}

/**
 * Annule un import de ventes (erreur de fichier, mauvais établissement) : les lignes de ce lot sont retirées d'ALTAIR,
 * le lot reste dans l'historique avec la date, l'auteur et le motif, et l'annulation est inscrite au journal d'audit
 * (nombre de lignes et totaux d'avant). Rien ne change dans Cashpad. Le même fichier peut ensuite être réimporté.
 */
export async function revertImport(ctx: AccessContext, batchId: string, reason: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.import");
  const why = reason.trim();
  if (why.length < 3) throw new SalesError("Indiquez le motif de l'annulation (3 caractères au moins).");
  const B = schema.salesImportBatches;
  const [b] = await dbx.select().from(B).where(and(eq(B.id, batchId), eq(B.organizationId, ctx.organizationId)));
  if (!b) throw new SalesError("Import introuvable.");
  await requireEstablishment(ctx, b.establishmentId, dbx);
  if (b.status !== "completed") throw new SalesError("Cet import est déjà annulé.");
  return dbx.transaction(async (tx) => {
    const removed = await tx.delete(schema.salesEntries).where(and(eq(schema.salesEntries.batchId, b.id), eq(schema.salesEntries.organizationId, ctx.organizationId))).returning({ id: schema.salesEntries.id });
    // L'empreinte du fichier est libérée (suffixée) pour permettre de réimporter une version corrigée ou le même fichier.
    await tx.update(B).set({ status: "reverted", revertedAt: now, revertedBy: ctx.userId, fileSha256: `${b.fileSha256}:annule:${now.getTime()}` }).where(eq(B.id, b.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "sales.revert", entityType: "sales_import_batch", entityId: b.id,
      before: { fileName: b.fileName, rows: b.rowCount, totalHt: b.totalHt, totalTtc: b.totalTtc, sha256: b.fileSha256, period: [b.periodFrom, b.periodTo] }, after: { removed: removed.length, reason: why.slice(0, 300) } });
    return { removed: removed.length };
  });
}
