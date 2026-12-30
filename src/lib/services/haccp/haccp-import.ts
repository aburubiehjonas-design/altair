/**
 * Import de l'historique HACCP d'un autre logiciel, par établissement.
 *
 * Intégrité vis-à-vis d'un contrôleur : les lignes importées vivent dans leur propre table, jamais dans les registres
 * d'ALTAIR. Elles ne comptent dans aucun taux ni aucune alerte, sont marquées « Importé » partout, gardent l'auteur écrit
 * par l'ancien logiciel, et le fichier d'origine reste téléchargeable avec son empreinte. Un import s'annule avec un
 * motif (il reste visible) ; rien ne se modifie.
 *
 * Importer et annuler : haccp.manage. Lire : haccp.view. Aperçu et enregistrement relisent tous deux le fichier : ce qui
 * est enregistré vient du fichier, jamais de valeurs renvoyées par le navigateur.
 */
import { parisDayBetween } from "@/lib/db/paris-day";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { contient, contientMots } from "@/lib/db/contient";
import { lotCite } from "@/lib/db/lot-contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { Period } from "@/lib/finance";
import { HaccpError } from "@/lib/haccp/errors";
import { parEtapes } from "@/lib/imports/par-etapes";
import { souffleur } from "@/lib/web/souffleur";
import {
  datesInText,
  dedupText,
  HaccpImportError,
  importKindLabel,
  isImportKind,
  sansJumeaux,
  kindFromTitle,
  MIXED,
  etapesHaccpHistory,
  periodOf,
  type ImportedRow,
  type ImportKind,
  type ParsedHistory,
  type UnreadableRow,
} from "@/lib/imports/haccp-history";
import { parisInstant } from "@/lib/reservations/rules";
import { fmtDateTime } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";

const B = schema.haccpImportBatches,
  R = schema.haccpImportedRecords;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK = 1000;
/**
 * Version de la lecture d'un fichier, notée au journal avec chaque import. À augmenter quand une correction change la conformité
 * lue : les fichiers importés avant sont alors relus une fois (haccp-import-relecture.ts). 2 : sens des titres (C01-298, C01-318).
 * 3 : une ligne annulée dans l'autre logiciel ne compte plus comme un écart (C07-248).
 */
export const LECTURE = 3;
const hash = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

type BatchKind = ImportKind | typeof MIXED;
export type ImportInput = { establishmentId: string; fileName: string; bytes: Uint8Array; kind?: string | null };

export type ImportPreview = {
  fileName: string;
  /** Registre du fichier, « mixte » s'il en contient plusieurs, null s'il reste à choisir. */
  kind: BatchKind | null;
  /** lignes : lues une à une ; document : PDF gardé tel quel ; deja : ce fichier exact est déjà importé. */
  mode: "lignes" | "document" | "deja";
  total: number;
  fresh: number;
  duplicates: number;
  nonConform: number;
  period: Period | null;
  unreadable: UnreadableRow[];
  unreadableCount: number;
  sample: ImportedRow[];
};

type Prepared = {
  preview: ImportPreview;
  rows: { row: ImportedRow; key: string }[];
  mime: string;
  sha256: string;
};

export function parisNow(now: Date) {
  const [d, time] = fmtDateTime(now).split(" ") as [string, string];
  return { day: d.split("/").reverse().join("-"), time };
}

/** Lignes déjà enregistrées (imports annulés exclus), retrouvées par leur clé. */
async function knownKeys(ctx: AccessContext, establishmentId: string, keys: string[], dbx: Pick<DB, "select">) {
  const known = new Set<string>();
  for (let i = 0; i < keys.length; i += CHUNK)
    for (const r of await dbx
      .select({ k: R.dedupKey })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, establishmentId),
          inArray(R.dedupKey, keys.slice(i, i + CHUNK)),
          isNull(R.cancelledAt),
        ),
      ))
      known.add(r.k);
  return known;
}

async function prepare(ctx: AccessContext, input: ImportInput, now: Date, dbx: DB): Promise<Prepared> {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const fileName =
    input.fileName
      .replace(/[\u0000-\u001f/\\]/g, " ")
      .trim()
      .slice(-160) || "fichier";
  const forced = input.kind && isImportKind(input.kind) ? input.kind : null;
  const sha256 = hash(input.bytes);
  const empty: ImportPreview = {
    fileName,
    kind: forced ?? kindFromTitle(fileName),
    mode: "deja",
    total: 0,
    fresh: 0,
    duplicates: 0,
    nonConform: 0,
    period: null,
    unreadable: [],
    unreadableCount: 0,
    sample: [],
  };
  const [same] = await dbx
    .select({ id: B.id, kind: B.kind })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, input.establishmentId),
        eq(B.sha256, sha256),
        isNull(B.cancelledAt),
      ),
    );
  if (same) return { preview: { ...empty, kind: same.kind as BatchKind }, rows: [], mime: "", sha256 };

  const opened = await openHistoryFile(fileName, input.bytes);
  const today = parisNow(now);
  let parsed: ParsedHistory;
  try {
    parsed = await parEtapes(etapesHaccpHistory(fileName, opened.tables, forced, today));
  } catch (e) {
    // Un PDF sans tableau lisible est gardé tel quel ; un tableur sans tableau est un refus.
    if (opened.pdfText === null || !(e instanceof HaccpImportError)) throw e;
    parsed = { kinds: [], rows: [], unreadable: [] };
  }
  const kind: BatchKind | null = parsed.kinds.length > 1 ? MIXED : (parsed.kinds[0] ?? null);
  const document: ImportPreview = {
    ...empty,
    kind: kind ?? forced ?? kindFromTitle(`${fileName} ${opened.pdfText?.slice(0, 400) ?? ""}`),
    mode: "document",
    period: periodOf(datesInText(opened.pdfText ?? "", today.day)),
  };
  if (opened.pdfText !== null && !parsed.rows.length) return { preview: document, rows: [], mime: opened.mime, sha256 };
  if (kind && !parsed.rows.length)
    throw new HaccpImportError(
      parsed.unreadable.length
        ? `Aucune ligne lisible (ligne ${parsed.unreadable[0]!.line} : ${parsed.unreadable[0]!.reason}).`
        : "Ce fichier ne contient aucun enregistrement : dans l'ancien logiciel, choisissez un mois rempli avant d'exporter.",
    );

  const unique = new Map<string, ImportedRow>();
  const seen = new Map<string, number>();
  const souffle = souffleur();
  for (const row of parsed.rows) {
    await souffle();
    // Deux lignes identiques dans un même fichier sont deux enregistrements : la 2e garde son rang dans sa clé.
    const text = dedupText(row);
    const rank = (seen.get(text) ?? 0) + 1;
    seen.set(text, rank);
    unique.set(hash(rank > 1 ? `${text}#${rank}` : text), row);
  }
  const known = await knownKeys(ctx, input.establishmentId, [...unique.keys()], dbx);
  const period = periodOf(parsed.rows.map((r) => r.day));
  const twins = await otherFormatMoments(ctx, input.establishmentId, opened.pdfText !== null, period, dbx);
  const fresh = sansJumeaux(parsed.rows, twins);
  const rows = [...unique].filter(([k, r]) => !known.has(k) && fresh.has(r)).map(([key, row]) => ({ key, row }));
  const preview: ImportPreview = {
    ...empty,
    kind,
    mode: "lignes",
    total: parsed.rows.length,
    fresh: rows.length,
    duplicates: parsed.rows.length - rows.length,
    nonConform: rows.filter((r) => r.row.conform === false).length,
    period,
    unreadable: parsed.unreadable.slice(0, 5),
    unreadableCount: parsed.unreadable.length,
    sample: rows.slice(0, 3).map((r) => r.row),
  };
  // PDF dont toutes les lignes sont déjà là (même mois importé en Excel) : gardé comme justificatif, sans ligne en double.
  if (opened.pdfText !== null && kind && !rows.length)
    return {
      preview: { ...document, kind, period: preview.period, duplicates: preview.duplicates },
      rows: [],
      mime: opened.mime,
      sha256,
    };
  return { preview, rows, mime: opened.mime, sha256 };
}

/**
 * Même mois exporté en Excel et en PDF : les textes diffèrent un peu (cellule coupée, icône), l'instant non. Une ligne
 * du même registre, à la même minute, venue de l'autre format est donc la même ligne (`sansJumeaux` compte les lignes).
 */
async function otherFormatMoments(
  ctx: AccessContext,
  establishmentId: string,
  isPdf: boolean,
  period: Period | null,
  dbx: DB,
) {
  if (!period) return [];
  const local = sql`(${R.occurredAt} AT TIME ZONE 'Europe/Paris')`;
  return dbx
    .select({
      kind: R.kind,
      item: R.item,
      day: sql<string>`to_char(${local}, 'YYYY-MM-DD')`,
      time: sql<string>`CASE WHEN ${R.hasTime} THEN to_char(${local}, 'HH24:MI') ELSE '' END`,
    })
    .from(R)
    .innerJoin(B, eq(B.id, R.batchId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        isNull(R.cancelledAt),
        isPdf ? sql`${B.mime} <> 'application/pdf'` : eq(B.mime, "application/pdf"),
        dayIn(period),
      ),
    );
}

/** Ce que contient le fichier, avant d'enregistrer quoi que ce soit. */
export async function previewHaccpImport(
  ctx: AccessContext,
  input: ImportInput,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  return (await prepare(ctx, input, now, dbx)).preview;
}

/** Enregistre un fichier : lignes nouvelles et fichier d'origine, dans la même transaction. */
export async function commitHaccpImport(ctx: AccessContext, input: ImportInput, now = new Date(), dbx: DB = defaultDb) {
  const { preview, rows: read, mime, sha256 } = await prepare(ctx, input, now, dbx);
  if (preview.mode === "deja" || (preview.mode === "lignes" && preview.kind && !read.length))
    return { added: 0, already: true, kind: preview.kind };
  const kind = preview.kind;
  if (!kind) throw new HaccpImportError("Choisissez d'abord ce que contient le fichier.");
  return dbx.transaction(async (tx) => {
    // Deux envois du même fichier en même temps : le second attend, puis ne garde que ses lignes nouvelles.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`haccp_import:${input.establishmentId}`}))`);
    const [dup] = await tx
      .select({ id: B.id })
      .from(B)
      .where(
        and(
          eq(B.organizationId, ctx.organizationId),
          eq(B.establishmentId, input.establishmentId),
          eq(B.sha256, sha256),
          isNull(B.cancelledAt),
        ),
      );
    if (dup) return { added: 0, already: true, kind };
    // Deux fichiers différents qui se recouvrent (mois et trimestre) : les lignes du premier sont lues une fois le verrou pris.
    const known = await knownKeys(
      ctx,
      input.establishmentId,
      read.map((r) => r.key),
      tx,
    );
    const rows = read.filter((r) => !known.has(r.key));
    if (preview.mode === "lignes" && !rows.length) return { added: 0, already: true, kind };
    const duplicates = preview.duplicates + read.length - rows.length;
    const [batch] = await tx
      .insert(B)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        kind,
        fileName: preview.fileName,
        mime,
        file: Buffer.from(input.bytes),
        fileSize: input.bytes.byteLength,
        sha256,
        periodFrom: preview.period?.from ?? null,
        periodTo: preview.period?.to ?? null,
        recordCount: rows.length,
        duplicateCount: duplicates,
        unreadableCount: preview.unreadableCount,
        createdBy: ctx.userId,
      })
      .returning({ id: B.id });
    let added = 0;
    for (let i = 0; i < rows.length; i += CHUNK)
      added += (
        await tx
          .insert(R)
          .values(
            rows.slice(i, i + CHUNK).map(({ row, key }) => ({
              organizationId: ctx.organizationId,
              establishmentId: input.establishmentId,
              batchId: batch!.id,
              kind: row.kind,
              occurredAt: parisInstant(row.day, row.time ?? "12:00"),
              hasTime: row.time !== null,
              item: row.item,
              detail: row.detail,
              value: row.value,
              conform: row.conform,
              correctiveAction: row.action,
              comment: row.comment,
              doneBy: row.by,
              dedupKey: key,
            })),
          )
          .returning({ id: R.id })
      ).length;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.import",
      entityType: "haccp_import_batch",
      entityId: batch!.id,
      after: {
        establishmentId: input.establishmentId,
        kind,
        fileName: preview.fileName,
        sha256,
        lecture: LECTURE,
        added,
        duplicates,
        unreadable: preview.unreadableCount,
        period: preview.period,
      },
    });
    return { added, already: false, kind };
  });
}

/** Imports d'un établissement, les plus récents d'abord (annulés compris, avec leur motif), sans le contenu des fichiers. */
export async function listHaccpImports(
  ctx: AccessContext,
  establishmentId: string,
  opts: { period?: Period; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({
      id: B.id,
      kind: B.kind,
      fileName: B.fileName,
      sha256: B.sha256,
      periodFrom: B.periodFrom,
      periodTo: B.periodTo,
      recordCount: B.recordCount,
      createdAt: B.createdAt,
      cancelledAt: B.cancelledAt,
      cancelReason: B.cancelReason,
      by: schema.users.displayName,
    })
    .from(B)
    .innerJoin(schema.users, eq(schema.users.id, B.createdBy))
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, establishmentId),
        // Un document dont les dates n'ont pas pu être lues est toujours listé : le taire le ferait oublier.
        opts.period
          ? sql`(${B.periodFrom} IS NULL OR (${B.periodFrom} <= ${opts.period.to} AND ${B.periodTo} >= ${opts.period.from}))`
          : undefined,
      ),
    )
    .orderBy(desc(B.createdAt))
    .limit(opts.limit ?? 500);
}

/** Annule un import entier avec un motif : ses lignes sortent de l'historique, l'import reste dans la liste. */
export async function cancelHaccpImport(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new HaccpError("Indiquez un motif (3 caractères au moins).");
  if (!UUID.test(id)) throw new HaccpError("Import introuvable.", { code: "introuvable" });
  const [b] = await dbx
    .select({ establishmentId: B.establishmentId, cancelledAt: B.cancelledAt, fileName: B.fileName })
    .from(B)
    .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)));
  if (!b) throw new HaccpError("Import introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, b.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const set = { cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why };
    const done = await tx
      .update(B)
      .set(set)
      .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId), isNull(B.cancelledAt)))
      .returning({ id: B.id });
    if (!done.length) throw new HaccpError("Import déjà annulé.");
    await tx
      .update(R)
      .set(set)
      .where(and(eq(R.batchId, id), eq(R.organizationId, ctx.organizationId), isNull(R.cancelledAt)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.import_cancel",
      entityType: "haccp_import_batch",
      entityId: id,
      after: { fileName: b.fileName, reason: why },
    });
  });
}

/** Fichier d'origine, tel qu'il a été déposé. */
export async function haccpImportFile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!UUID.test(id)) throw new HaccpError("Import introuvable.", { code: "introuvable" });
  const [b] = await dbx
    .select({
      establishmentId: B.establishmentId,
      fileName: B.fileName,
      mime: B.mime,
      file: B.file,
      kind: B.kind,
      createdAt: B.createdAt,
      cancelledAt: B.cancelledAt,
    })
    .from(B)
    .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)));
  if (!b) throw new HaccpError("Import introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, b.establishmentId, dbx);
  return b;
}

const dayIn = (p: Period) => parisDayBetween(R.occurredAt, p.from, p.to);

/** Lignes importées d'une période (annulées exclues), les plus récentes d'abord. */
export async function listImportedRecords(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { kind?: ImportKind; limit: number },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return dbx
    .select({ r: R, establishmentName: schema.establishments.name })
    .from(R)
    .innerJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, establishmentIds),
        isNull(R.cancelledAt),
        opts.kind ? eq(R.kind, opts.kind) : undefined,
        dayIn(period),
      ),
    )
    .orderBy(desc(R.occurredAt), R.item)
    .limit(opts.limit);
}

/** Combien de lignes importées, tous établissements confondus, sur une période. */
export async function countImportedRecords(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  kind: ImportKind,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return 0;
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const [n] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, establishmentIds),
        isNull(R.cancelledAt),
        eq(R.kind, kind),
        dayIn(period),
      ),
    );
  return n?.n ?? 0;
}

/** Lignes montrées par une recherche de lot. Au-delà, `incomplete` le dit : un rappel n'oublie rien en silence. */
const MAX_IMPORTED_LOTS = 1000;
/** Lignes importées qui citent un lot ou un produit (rappel produit : l'historique d'avant ALTAIR compte aussi). */
export async function searchImportedLot(
  ctx: AccessContext,
  establishmentIds: string[],
  query: string,
  dbx: DB = defaultDb,
  max = MAX_IMPORTED_LOTS,
) {
  assertPermission(ctx, "haccp.view");
  const q = query.trim().slice(0, 60);
  if (q.length < 2 || !establishmentIds.length) return { rows: [], incomplete: false };
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await dbx
    .select({ r: R, establishmentName: schema.establishments.name })
    .from(R)
    .innerJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, establishmentIds),
        inArray(R.kind, ["tracabilite", "receptions"]),
        isNull(R.cancelledAt),
        or(
          contient(R.item, like),
          contient(R.detail, like),
          /\d/.test(q) ? undefined : contientMots([R.item, R.detail], q),
          lotCite(sql`concat_ws(' · ', ${R.item}, ${R.detail})`, q),
        ),
      ),
    )
    .orderBy(desc(R.occurredAt))
    .limit(max + 1);
  return {
    rows: rows.slice(0, max).map(({ r, establishmentName }) => ({ ...r, establishmentName })),
    incomplete: rows.length > max,
  };
}

/** Date affichée d'une ligne importée : sans heure quand le fichier ne la donne pas. */
export const importedMoment = (r: { occurredAt: Date; hasTime: boolean }) =>
  r.hasTime ? fmtDateTime(r.occurredAt) : fmtDateTime(r.occurredAt).slice(0, 10);

export { importKindLabel };
