import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { morceaux } from "@/lib/cache/morceaux";
import { cache } from "react";
import { and, desc, eq, getTableColumns, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { lireDirect } from "@/lib/db/lecture-directe";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { parEtapes } from "@/lib/imports/par-etapes";
import type { ImportIssue } from "@/lib/imports/sales-csv";
import {
  SALES_SOURCE,
  etapesSalesImport,
  type SalesFormat,
  type SalesFormatChoice,
  type SalesImportParse,
} from "@/lib/imports/sales-format";
import type { Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { motifSaisi } from "@/lib/format/motif";

export type ImportOutcome =
  | {
      ok: true;
      batchId: string;
      rows: number;
      totals: { ht: string; ttc: string; vat: string };
      warnings: ImportIssue[];
      format: SalesFormat;
      payments: number;
    }
  | { ok: false; errors: ImportIssue[]; warnings: ImportIssue[] };

/**
 * Importe un fichier de ventes (ALTAIR v1 ou v2, détection par les en-têtes ou choix forcé). Tout ou rien : une seule
 * erreur bloque l'import complet (transaction). Doublons détectés au niveau fichier (SHA-256), ligne (empreinte commune
 * v1/v2 sans champ enrichi) et ticket (FIN-SALES-002 : dès qu'un lot v2 est en jeu, un même ticket du même jour ne peut
 * venir que d'un seul lot). Cashpad n'est jamais modifié : ALTAIR n'enregistre qu'une copie.
 */
export async function importSalesFile(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    fileName: string;
    content: string;
    today: string;
    format?: SalesFormatChoice;
    mappedExport?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<ImportOutcome> {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const parsed = await parEtapes(
    etapesSalesImport(input.content, {
      today: input.today,
      format: input.format,
      mappedExport: input.mappedExport,
    }),
  );
  if (parsed.errors.length) return { ok: false, errors: parsed.errors.slice(0, 200), warnings: parsed.warnings };
  return importParsedSales(
    {
      organizationId: ctx.organizationId,
      establishmentId: input.establishmentId,
      userId: ctx.userId,
      fileName: input.fileName,
      source: SALES_SOURCE[parsed.format],
    },
    parsed,
    dbx,
  );
}

/**
 * Enregistrement d'un fichier de ventes déjà lu et contrôlé (sans erreur). Utilisé par l'import à la main et par la
 * caisse branchée (Cashpad, v0.635.2), qui n'a pas toujours de personne connectée : l'appelant a vérifié les droits et
 * l'établissement (organisation filtrée).
 */
export async function importParsedSales(
  input: { organizationId: string; establishmentId: string; userId: string; fileName: string; source: string },
  parsed: SalesImportParse,
  dbx: DB = defaultDb,
): Promise<ImportOutcome> {
  const ctx = { organizationId: input.organizationId, userId: input.userId };
  return dbx.transaction<ImportOutcome>(
    async (tx) => {
      // Deux exports du même établissement peuvent contenir le même ticket avec des lignes différentes.
      // Le second contrôle doit lire les ventes du premier import après son enregistrement.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('sales.import:' || ${input.establishmentId}::uuid::text, 0))`,
      );

      const [dupFile] = await tx
        .select({ id: schema.salesImportBatches.id, at: schema.salesImportBatches.createdAt })
        .from(schema.salesImportBatches)
        .where(
          and(
            eq(schema.salesImportBatches.establishmentId, input.establishmentId),
            eq(schema.salesImportBatches.fileSha256, parsed.fileSha256),
          ),
        );
      if (dupFile)
        return {
          ok: false,
          errors: [
            {
              line: 0,
              message: `Ce fichier a déjà été importé le ${dupFile.at.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}.`,
            },
          ],
          warnings: [],
        };

      const hashes = parsed.rows.map((r) => r.rowHash);
      const existing: { h: string }[] = [];
      for (let i = 0; i < hashes.length; i += 1000) {
        existing.push(
          ...(await tx
            .select({ h: schema.salesEntries.rowHash })
            .from(schema.salesEntries)
            .where(
              and(
                eq(schema.salesEntries.establishmentId, input.establishmentId),
                inArray(schema.salesEntries.rowHash, hashes.slice(i, i + 1000)),
              ),
            )),
        );
      }
      if (existing.length) {
        const set = new Set(existing.map((e) => e.h));
        const dupLines = parsed.rows.filter((r) => set.has(r.rowHash)).slice(0, 50);
        return {
          ok: false,
          errors: dupLines.map((r) => ({
            line: r.line,
            message: `vente déjà importée (ticket ${r.ticketRef} du ${r.businessDate.split("-").reverse().join("/")})`,
          })),
          warnings: parsed.warnings,
        };
      }
      if (parsed.payments.length) {
        const P = schema.salesPayments;
        const ph = parsed.payments.map((p) => p.rowHash);
        const dupPay: { h: string }[] = [];
        for (let i = 0; i < ph.length; i += 1000) {
          dupPay.push(
            ...(await tx
              .select({ h: P.rowHash })
              .from(P)
              .where(and(eq(P.establishmentId, input.establishmentId), inArray(P.rowHash, ph.slice(i, i + 1000))))),
          );
        }
        if (dupPay.length) {
          const set = new Set(dupPay.map((e) => e.h));
          return {
            ok: false,
            errors: parsed.payments
              .filter((p) => set.has(p.rowHash))
              .slice(0, 50)
              .map((p) => ({
                line: p.line,
                message: `paiement déjà importé (ticket ${p.ticketRef} du ${p.businessDate.split("-").reverse().join("/")})`,
              })),
            warnings: parsed.warnings,
          };
        }
      }
      const ticketDup = await ticketConflicts(
        ctx.organizationId,
        input.establishmentId,
        parsed.format,
        parsed.rows,
        tx,
      );
      if (ticketDup.length) return { ok: false, errors: ticketDup, warnings: parsed.warnings };

      const dates = parsed.rows.map((r) => r.businessDate).sort();
      await assertPeriodOpen(
        tx,
        ctx.organizationId,
        input.establishmentId,
        { from: dates[0]!, to: dates[dates.length - 1]! },
        (m) => new SalesError(m),
      );
      const v2 = parsed.format === "v2";
      const [batch] = await tx
        .insert(schema.salesImportBatches)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: input.establishmentId,
          source: input.source,
          fileName: input.fileName.slice(0, 200),
          fileSha256: parsed.fileSha256,
          rowCount: parsed.rows.length,
          totalHt: parsed.totals.ht,
          totalTtc: parsed.totals.ttc,
          periodFrom: dates[0]!,
          periodTo: dates[dates.length - 1]!,
          status: "completed",
          importedBy: ctx.userId,
          paymentCount: parsed.payments.length,
        })
        .returning({ id: schema.salesImportBatches.id });
      for (let i = 0; i < parsed.rows.length; i += 1000) {
        await tx.insert(schema.salesEntries).values(
          parsed.rows.slice(i, i + 1000).map((r) => ({
            organizationId: ctx.organizationId,
            establishmentId: input.establishmentId,
            batchId: batch!.id,
            businessDate: r.businessDate,
            ticketRef: r.ticketRef,
            category: r.category,
            amountHt: r.amountHt,
            vatRate: r.vatRate,
            vatAmount: r.vatAmount,
            amountTtc: r.amountTtc,
            covers: r.covers,
            paymentMethod: r.paymentMethod,
            dataStatus: "real_unvalidated" as const,
            rowHash: r.rowHash,
            formatVersion: v2 ? 2 : 1,
            ...(v2
              ? {
                  lineRef: r.lineRef ?? null,
                  soldTime: r.soldTime ?? null,
                  service: r.service ?? null,
                  product: r.product ?? null,
                  productCode: r.productCode ?? null,
                  quantity: r.quantity ?? null,
                  serverName: r.serverName ?? null,
                  tableLabel: r.tableLabel ?? null,
                  channel: r.channel ?? null,
                  discountTtc: r.discountTtc ?? null,
                  compTtc: r.compTtc ?? null,
                }
              : {}),
          })),
        );
      }
      for (let i = 0; i < parsed.payments.length; i += 1000) {
        await tx.insert(schema.salesPayments).values(
          parsed.payments.slice(i, i + 1000).map((p) => ({
            organizationId: ctx.organizationId,
            establishmentId: input.establishmentId,
            batchId: batch!.id,
            businessDate: p.businessDate,
            ticketRef: p.ticketRef,
            method: p.method,
            amountTtc: p.amountTtc,
            rowHash: p.rowHash,
            dataStatus: "real_unvalidated" as const,
          })),
        );
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "sales.import",
        entityType: "sales_import_batch",
        entityId: batch!.id,
        after: {
          fileName: input.fileName,
          rows: parsed.rows.length,
          totals: parsed.totals,
          sha256: parsed.fileSha256,
          format: input.source,
          payments: parsed.payments.length,
          enrichedColumns: parsed.enrichedColumns,
        },
      });
      return {
        ok: true,
        batchId: batch!.id,
        rows: parsed.rows.length,
        totals: parsed.totals,
        warnings: parsed.warnings,
        format: parsed.format,
        payments: parsed.payments.length,
      };
    },
    { isolationLevel: "read committed" },
  );
}

/**
 * Doublon par ticket (FIN-SALES-002) : un import v2 est refusé si un ticket (date, référence) existe déjà, quel que soit
 * le format du lot existant ; un import v1 seulement si ce ticket existe déjà dans un lot v2. Tant qu'aucun lot v2 n'existe,
 * le comportement du v1 est donc inchangé. Évite de compter deux fois une journée importée en v1 puis en v2 enrichi.
 */
async function ticketConflicts(
  organizationId: string,
  establishmentId: string,
  format: SalesFormat,
  rows: readonly { line: number; businessDate: string; ticketRef: string }[],
  dbx: Pick<DB, "select">,
): Promise<ImportIssue[]> {
  if (!rows.length) return [];
  const S = schema.salesEntries,
    B = schema.salesImportBatches;
  if (format === "v1") {
    const [anyV2] = await dbx
      .select({ id: S.id })
      .from(S)
      .where(and(eq(S.organizationId, organizationId), eq(S.establishmentId, establishmentId), eq(S.formatVersion, 2)))
      .limit(1);
    if (!anyV2) return [];
  }
  const dates = rows.map((r) => r.businessDate).sort();
  const existing = await dbx
    .select({ d: S.businessDate, ref: S.ticketRef, file: B.fileName, at: B.createdAt })
    .from(S)
    .innerJoin(B, eq(B.id, S.batchId))
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.businessDate, dates[0]!),
        lte(S.businessDate, dates[dates.length - 1]!),
        ...(format === "v1" ? [eq(S.formatVersion, 2)] : []),
      ),
    )
    .groupBy(S.businessDate, S.ticketRef, B.fileName, B.createdAt);
  if (!existing.length) return [];
  const known = new Map(existing.map((e) => [`${e.d}|${e.ref.trim()}`, e]));
  const out: ImportIssue[] = [];
  const reported = new Set<string>();
  for (const r of rows) {
    const k = `${r.businessDate}|${r.ticketRef.trim()}`;
    const e = known.get(k);
    if (!e || reported.has(k)) continue;
    reported.add(k);
    out.push({
      line: r.line,
      column: "reference",
      message: `ticket ${r.ticketRef} du ${r.businessDate.split("-").reverse().join("/")} déjà importé (import « ${e.file} » du ${e.at.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })})`,
    });
    if (out.length >= 50) break;
  }
  return out;
}

/** Lignes de vente chargées au plus pour un calcul ligne à ligne (TEC-001) : environ 200 Mo de mémoire au pire (2,4 Ko par ligne mesurés). */
export const SALES_DETAIL_MAX_LINES = 80_000;

/** Volume trop grand pour un écran de détail : message à afficher tel quel (jamais un arrêt du serveur). */
export class SalesVolumeError extends DomainError {
  override name = "SalesVolumeError";
}

/** Sans les trois colonnes qu'aucun écran ne lit (organisation, empreinte d'import, date de création) : lecture plus légère. */
const {
  organizationId: _organization,
  rowHash: _rowHash,
  createdAt: _createdAt,
  ...SALE_COLUMNS
} = getTableColumns(schema.salesEntries);
/** Colonnes lues par les tableaux de l'analyse (`AnalysisLineInput`). */
const {
  id: _id,
  vatRate: _vatRate,
  vatAmount: _vatAmount,
  paymentMethod: _paymentMethod,
  lineRef: _lineRef,
  ...ANALYSIS_COLUMNS
} = SALE_COLUMNS;

/**
 * Lignes de vente d'une période, pour les écrans de détail (analyse, tickets, serveurs, indicateurs).
 * Garde-fou mémoire (TEC-001) : au-delà de SALES_DETAIL_MAX_LINES, refus avec un message clair au lieu de faire tomber le
 * serveur. Les totaux (résultat estimé, Centre de commande) sont calculés en base et ne passent pas par ici.
 */
export async function listSales(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  await assertReadableVolume(ctx, establishmentIds, period, dbx);
  return readSales(ctx, establishmentIds, period, dbx);
}
const readSales = (ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB) =>
  lireDirect(dbx, SALE_COLUMNS, schema.salesEntries, salesWhere(ctx, establishmentIds, period));

/**
 * Ventes et paiements d'une période, lus ensemble une fois le volume accepté (C10-139) : une période trop longue était refusée
 * après avoir lu 88 000 paiements pour rien, à chaque ouverture.
 */
export async function listSalesAndPayments(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [[], []];
  await assertReadableVolume(ctx, establishmentIds, period, dbx);
  return Promise.all([
    readSales(ctx, establishmentIds, period, dbx),
    listSalePayments(ctx, establishmentIds, period, dbx),
  ]);
}

/** Les mêmes lignes, avec les seules colonnes que lisent les tableaux de l'analyse des ventes (vitesse, tour 101). */
export async function listSalesForAnalysis(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  await assertReadableVolume(ctx, establishmentIds, period, dbx);
  return lireDirect(dbx, ANALYSIS_COLUMNS, schema.salesEntries, salesWhere(ctx, establishmentIds, period));
}

/** Comptage borné : la base s'arrête à SALES_DETAIL_MAX_LINES + 1 lignes au lieu de tout compter. */
async function assertReadableVolume(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB) {
  const capped = dbx
    .select({ one: sql`1` })
    .from(schema.salesEntries)
    .where(salesWhere(ctx, establishmentIds, period))
    .limit(SALES_DETAIL_MAX_LINES + 1)
    .as("capped");
  const [{ n } = { n: 0 }] = await dbx.select({ n: sql<number>`count(*)::int` }).from(capped);
  if (n > SALES_DETAIL_MAX_LINES) {
    throw new SalesVolumeError(
      `La période choisie compte plus de ${SALES_DETAIL_MAX_LINES.toLocaleString("fr-FR")} lignes de vente : c'est trop pour le détail ligne à ligne. Réduisez la période ou le nombre d'établissements.`,
    );
  }
}

/**
 * Totaux utiles au résultat estimé, AGRÉGÉS EN BASE (TEC-001) : une ligne par établissement, jour, statut, import, canal,
 * moyen de paiement et « couverts renseignés ou non », au lieu d'une ligne par article vendu. Sommes en `numeric`
 * (exactes au centime, aucun flottant) ; `lines` garde le nombre de lignes de vente (avertissements « N ligne(s) sans couverts »).
 * Un groupe de 15 restaurants sur un an : quelques dizaines de milliers de lignes au lieu de plusieurs millions.
 */
export async function listSalesTotals(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  // PERF-21 (audit performance 19/12/2026) : le Pré-bilan demandait 5 fois les mêmes totaux ; une seule lecture par
  // affichage. Base par défaut seulement (jamais une transaction), comme payrollCostInputs.
  if (dbx !== defaultDb) return salesTotalsUncached(ctx, establishmentIds, period, dbx);
  return salesTotalsMemo(
    ctx.organizationId,
    ctx.userId,
    [...establishmentIds].sort().join(","),
    period.from,
    period.to,
    ctx,
  );
}

const salesTotalsMemo = cache(
  async (_org: string, _user: string, ests: string, from: string, to: string, ctx: AccessContext) =>
    (await Promise.all(morceaux({ from, to }).map((p) => salesTotalsKept(ctx, ests, p)))).flat(),
);
const salesTotalsKept = (ctx: AccessContext, ests: string, { from, to }: Period) =>
  KEPT_TOTALS.lire(
    `${ctx.organizationId}|${ests}|${from}|${to}`,
    () =>
      empreinteDe(defaultDb, [
        { suivie: "sales_entries", org: ctx.organizationId, scopes: ests.split(","), jours: { from, to } },
      ]),
    () => salesTotalsUncached(ctx, ests.split(","), { from, to }, defaultDb),
  );
/**
 * Totaux relus seulement quand une vente de ces établissements a changé (vitesse, tour 29), et seulement pour le passé ou le
 * mois en cours (tour 91) : ils sont regroupés par jour, et un ticket ne couvre qu'un jour.
 */
const KEPT_TOTALS = new LectureGardee<Awaited<ReturnType<typeof salesTotalsUncached>>>((v) => v.length);

/**
 * Ventes de la période, chacune avec les couverts de son ticket (C19-307) : ils donnent la part du CA TTC à diviser par les
 * couverts. Un ticket de bar ou à emporter (aucun couvert, ou 0) n'y entre pas. Une fenêtre lue dans l'ordre des jours, et
 * non une jointure : sur une base qui vient de recevoir un gros import, la jointure prenait plus de 30 secondes.
 */
function salesWithTicketCovers(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB) {
  const e = schema.salesEntries;
  const v = dbx
    .select({
      id: e.id,
      establishmentId: e.establishmentId,
      businessDate: e.businessDate,
      amountHt: e.amountHt,
      amountTtc: e.amountTtc,
      covers: e.covers,
      dataStatus: e.dataStatus,
      batchId: e.batchId,
      channel: e.channel,
      paymentMethod: e.paymentMethod,
      service: e.service,
      soldTime: e.soldTime,
      ticketCovers: sql<
        number | null
      >`max(${e.covers}) OVER (PARTITION BY ${e.establishmentId}, ${e.businessDate}, btrim(${e.ticketRef}))`.as(
        "ticket_covers",
      ),
    })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .as("ventes");
  return { v, seatedTtc: sql<string>`coalesce(sum(${v.amountTtc}) FILTER (WHERE ${v.ticketCovers} > 0), 0)::text` };
}

async function salesTotalsUncached(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB) {
  const { v, seatedTtc } = salesWithTicketCovers(ctx, establishmentIds, period, dbx);
  const coversMissing = sql`(${v.covers} IS NULL)`;
  return await dbx
    .select({
      id: sql<string>`min(${v.id}::text)`,
      establishmentId: v.establishmentId,
      businessDate: v.businessDate,
      amountHt: sql<string>`sum(${v.amountHt})::text`,
      amountTtc: sql<string>`sum(${v.amountTtc})::text`,
      covers: sql<number | null>`sum(${v.covers})::int`,
      /** Part du TTC des tickets qui portent des couverts. */
      seatedTtc,
      lines: sql<number>`count(*)::int`,
      dataStatus: v.dataStatus,
      batchId: v.batchId,
      channel: v.channel,
      paymentMethod: v.paymentMethod,
    })
    .from(v)
    .groupBy(v.establishmentId, v.businessDate, v.dataStatus, v.batchId, v.channel, v.paymentMethod, coversMissing);
}

/**
 * Ventes regroupées par article (produit et catégorie) ou par endroit (table et canal), additionnées en base : de quoi
 * répondre « combien de vin vendu hier » sans lire chaque ligne. `quantity` est null si une ligne n'a pas de quantité.
 */
export async function salesGrouped(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  par: "article" | "endroit",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  const [nom, groupe] = par === "article" ? [e.product, e.category] : [e.tableLabel, e.channel];
  return dbx
    .select({
      nom,
      groupe,
      quantity: sql<string | null>`CASE WHEN bool_and(${e.quantity} IS NOT NULL) THEN sum(${e.quantity})::text END`,
      amountHt: sql<string>`sum(${e.amountHt})::text`,
      amountTtc: sql<string>`sum(${e.amountTtc})::text`,
    })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .groupBy(nom, groupe);
}

/** Les mêmes ventes par article, un total par jour de vente : « combien de desserts par jour ». */
export async function salesGroupedByDay(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  return dbx
    .select({
      jour: e.businessDate,
      nom: e.product,
      groupe: e.category,
      quantity: sql<string | null>`CASE WHEN bool_and(${e.quantity} IS NOT NULL) THEN sum(${e.quantity})::text END`,
      amountHt: sql<string>`sum(${e.amountHt})::text`,
    })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .groupBy(e.businessDate, e.product, e.category);
}

/**
 * Combien de tickets dépassent un montant TTC, et les plus gros d'entre eux (IA.LTAIR). Compté en base : une année entière ne
 * charge pas ses lignes. Un ticket = un établissement, une date et un numéro, comme sur la page Tickets.
 */
export async function countTicketsByAmount(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  limite: { de?: string; a?: string; compris?: true },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return { total: 0, gardes: 0, premiers: [] };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  const ref = sql<string>`trim(${e.ticketRef})`;
  const t = dbx
    .select({ jour: e.businessDate, ref: ref.as("ref"), ttc: sql<string>`sum(${e.amountTtc})`.as("somme") })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .groupBy(e.establishmentId, e.businessDate, ref)
    .as("t");
  const { de, a, compris } = limite;
  const garde = and(
    de ? (compris || a ? sql`${t.ttc} >= ${de}::numeric` : sql`${t.ttc} > ${de}::numeric`) : undefined,
    a ? (de ? sql`${t.ttc} <= ${a}::numeric` : sql`${t.ttc} < ${a}::numeric`) : undefined,
  );
  const [[n], premiers] = await Promise.all([
    dbx
      .select({ total: sql<number>`count(*)::int`, gardes: sql<number>`(count(*) FILTER (WHERE ${garde}))::int` })
      .from(t),
    dbx
      .select({ jour: t.jour, ref: t.ref, ttc: sql<string>`${t.ttc}::text`.as("montant") })
      .from(t)
      .where(garde)
      .orderBy(desc(t.ttc), t.jour, t.ref)
      .limit(10),
  ]);
  return { total: n?.total ?? 0, gardes: n?.gardes ?? 0, premiers };
}

/** Dernier jour de ventes reçu avant cette date, par établissement. Aucun montant. */
export async function lastSalesDays(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return new Map();
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  const rows = await dbx
    .select({ id: e.establishmentId, day: sql<string>`max(${e.businessDate})::text` })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .groupBy(e.establishmentId);
  return new Map(rows.map((r) => [r.id, r.day]));
}

/**
 * Ventes HT et couverts de chaque jour, par service. L'heure n'est rendue que sans service écrit : elle permet de le
 * déduire des horaires réglés. `covers` est null si une ligne n'a pas de couverts ; `coversKnown` additionne ceux qui sont
 * connus, et `seatedTtc` le TTC de leurs tickets (dépense par couvert, C19-307).
 */
export async function salesByDayAndService(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const { v, seatedTtc } = salesWithTicketCovers(ctx, establishmentIds, period, dbx);
  const service = sql<string | null>`nullif(trim(${v.service}), '')`;
  const soldTime = sql<string | null>`CASE WHEN nullif(trim(${v.service}), '') IS NULL THEN ${v.soldTime}::text END`;
  return dbx
    .select({
      establishmentId: v.establishmentId,
      businessDate: v.businessDate,
      service,
      soldTime,
      amountHt: sql<string>`sum(${v.amountHt})::text`,
      amountTtc: sql<string>`sum(${v.amountTtc})::text`,
      covers: sql<number | null>`CASE WHEN bool_and(${v.covers} IS NOT NULL) THEN sum(${v.covers})::int END`,
      coversKnown: sql<number>`coalesce(sum(${v.covers}), 0)::int`,
      seatedTtc,
    })
    .from(v)
    .groupBy(v.establishmentId, v.businessDate, service, soldTime);
}

/**
 * Produits vendus par jour de la semaine (1 = lundi) et par service. Comme ci-dessus, l'heure n'est rendue que sans service
 * écrit. Regroupé en base par jour de la semaine : une année ne charge pas une ligne par jour.
 */
export async function salesProductsByService(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const e = schema.salesEntries;
  const service = sql<string | null>`nullif(trim(${e.service}), '')`;
  const soldTime = sql<string | null>`CASE WHEN nullif(trim(${e.service}), '') IS NULL THEN ${e.soldTime}::text END`;
  const isoDay = sql<number>`extract(isodow from ${e.businessDate})::int`;
  return dbx
    .select({
      establishmentId: e.establishmentId,
      isoDay,
      service,
      soldTime,
      product: e.product,
      quantity: sql<string | null>`CASE WHEN bool_and(${e.quantity} IS NOT NULL) THEN sum(${e.quantity})::text END`,
      amountHt: sql<string>`sum(${e.amountHt})::text`,
    })
    .from(e)
    .where(salesWhere(ctx, establishmentIds, period))
    .groupBy(e.establishmentId, isoDay, service, soldTime, e.product);
}

function salesWhere(ctx: AccessContext, establishmentIds: string[], period: Period) {
  return and(
    eq(schema.salesEntries.organizationId, ctx.organizationId),
    inArray(schema.salesEntries.establishmentId, establishmentIds),
    gte(schema.salesEntries.businessDate, period.from),
    lte(schema.salesEntries.businessDate, period.to),
  );
}

export async function listImportBatches(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({ b: schema.salesImportBatches, by: schema.users.displayName })
    .from(schema.salesImportBatches)
    .innerJoin(schema.users, eq(schema.users.id, schema.salesImportBatches.importedBy))
    .where(
      and(
        eq(schema.salesImportBatches.organizationId, ctx.organizationId),
        inArray(schema.salesImportBatches.establishmentId, establishmentIds),
      ),
    )
    .orderBy(desc(schema.salesImportBatches.createdAt))
    .limit(50);
}

/** Lignes de paiement (format v2) de la période : hors chiffre d'affaires, servent à la répartition par mode de paiement (FIN-SALES-005). */
export async function listSalePayments(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  if (!establishmentIds.length) return [];
  const P = schema.salesPayments;
  const { id, establishmentId, batchId, businessDate, ticketRef, method, amountTtc, dataStatus } = P;
  return lireDirect(
    dbx,
    { id, establishmentId, batchId, businessDate, ticketRef, method, amountTtc, dataStatus },
    P,
    and(
      eq(P.organizationId, ctx.organizationId),
      inArray(P.establishmentId, establishmentIds),
      gte(P.businessDate, period.from),
      lte(P.businessDate, period.to),
    ),
  );
}

/** Empreinte des lignes de `listSales` et de `listSalePayments` d'une période : change dès que l'une d'elles change. */
export function salesPrint(ctx: AccessContext, establishmentIds: string[], period: Period, dbx: DB) {
  const P = schema.salesPayments;
  return empreinteDe(dbx, [
    { suivie: "sales_entries", org: ctx.organizationId, scopes: establishmentIds, jours: period },
    {
      table: P,
      where: and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.establishmentId, establishmentIds),
        gte(P.businessDate, period.from),
        lte(P.businessDate, period.to),
      ),
    },
  ]);
}

export class SalesError extends DomainError {}

/**
 * Annule un import de ventes (erreur de fichier, mauvais établissement) : les lignes de ce lot sont retirées d'ALTAIR,
 * le lot reste dans l'historique avec la date, l'auteur et le motif, et l'annulation est inscrite au journal d'audit
 * (nombre de lignes et totaux d'avant). Rien ne change dans Cashpad. Le même fichier peut ensuite être réimporté.
 */
export async function revertImport(
  ctx: AccessContext,
  batchId: string,
  reason: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.import");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new SalesError("Indiquez le motif de l'annulation (3 caractères au moins).");
  if (!isUuid(batchId)) throw new SalesError("Import introuvable.", { code: "introuvable" });
  const B = schema.salesImportBatches;
  const [b] = await dbx
    .select()
    .from(B)
    .where(and(eq(B.id, batchId), eq(B.organizationId, ctx.organizationId)));
  if (!b) throw new SalesError("Import introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, b.establishmentId, dbx);
  if (b.status !== "completed") throw new SalesError("Cet import est déjà annulé.");
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    b.establishmentId,
    { from: b.periodFrom, to: b.periodTo },
    (m) => new SalesError(m),
  );
  return dbx.transaction(async (tx) => {
    const removed = await tx
      .delete(schema.salesEntries)
      .where(and(eq(schema.salesEntries.batchId, b.id), eq(schema.salesEntries.organizationId, ctx.organizationId)))
      .returning({ id: schema.salesEntries.id });
    const removedPayments = await tx
      .delete(schema.salesPayments)
      .where(and(eq(schema.salesPayments.batchId, b.id), eq(schema.salesPayments.organizationId, ctx.organizationId)))
      .returning({ id: schema.salesPayments.id });
    // L'empreinte du fichier est libérée (suffixée) pour permettre de réimporter une version corrigée ou le même fichier.
    const [done] = await tx
      .update(B)
      .set({
        status: "reverted",
        revertedAt: now,
        revertedBy: ctx.userId,
        fileSha256: `${b.fileSha256}:annule:${now.getTime()}`,
      })
      .where(and(eq(B.id, b.id), eq(B.status, "completed")))
      .returning({ id: B.id });
    if (!done) throw new SalesError("Cet import est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.revert",
      entityType: "sales_import_batch",
      entityId: b.id,
      before: {
        fileName: b.fileName,
        rows: b.rowCount,
        totalHt: b.totalHt,
        totalTtc: b.totalTtc,
        sha256: b.fileSha256,
        period: [b.periodFrom, b.periodTo],
        source: b.source,
        payments: b.paymentCount,
      },
      after: { removed: removed.length, removedPayments: removedPayments.length, reason: why.slice(0, 300) },
    });
    return { removed: removed.length };
  });
}
