/**
 * Documents de l'établissement et échéances (lot 8, étape 2).
 * Chaque document (assurance, bail, licence, contrôle, contrat…) a une catégorie, une échéance facultative et un délai de rappel ;
 * le fichier (PDF ou photo) est rangé en base. Un renouvellement crée la nouvelle version et archive l'ancienne.
 * Les échéances proches ou dépassées remontent dans le centre d'alertes.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DOC_CATEGORIES, dueState, isDocCategory } from "@/lib/business-docs/rules";
import { sniffMime } from "./employee-space";
import { writeAudit } from "./audit";
import { requireEstablishment, resolveEstablishmentScope } from "./scope";

export class DocError extends Error {}
export const MAX_DOC_BYTES = Math.floor(4.5 * 1024 * 1024);
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const optDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);
const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

export const docSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  category: z.string().refine(isDocCategory, "Catégorie obligatoire"),
  title: z.string().trim().min(2, "Intitulé obligatoire").max(120),
  party: opt(120),
  reference: opt(80),
  issuedOn: optDate,
  expiresOn: optDate,
  reminderDays: z.coerce.number().int().min(0, "Rappel : 0 à 365 jours").max(365, "Rappel : 0 à 365 jours").optional(),
  annualCost: z.string().trim().optional().nullable().transform((v) => (v ? v.replace(/[\s  €]/g, "").replace(",", ".") : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Montant annuel invalide (ex. 1 250,00)"),
  notes: opt(2000),
}).refine((v) => !v.issuedOn || !v.expiresOn || v.expiresOn >= v.issuedOn, { message: "L'échéance précède la date du document." });
export type DocInput = z.input<typeof docSchema>;
export interface DocFile { fileName: string; bytes: Uint8Array }

function checkFile(f: DocFile | null) {
  if (!f || !f.bytes.length) return null;
  if (f.bytes.length > MAX_DOC_BYTES) throw new DocError("Fichier trop lourd : 4,5 Mo au maximum (photographiez la page ou compressez le PDF).");
  const mime = sniffMime(f.bytes);
  if (!mime) throw new DocError("Format accepté : PDF, JPEG, PNG ou WebP.");
  const fileName = f.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  return { fileName, mime, size: f.bytes.length, data: Buffer.from(f.bytes), sha256: createHash("sha256").update(f.bytes).digest("hex") };
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new DocError("Document introuvable.");
  const [d] = await dbx.select().from(schema.businessDocuments).where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId)));
  if (!d) throw new DocError("Document introuvable.");
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return d;
}

const values = (v: z.output<typeof docSchema>) => ({
  establishmentId: v.establishmentId, category: v.category, title: v.title, party: v.party, reference: v.reference, issuedOn: v.issuedOn, expiresOn: v.expiresOn,
  reminderDays: v.reminderDays ?? DOC_CATEGORIES.find((c) => c.code === v.category)!.reminder, annualCost: v.annualCost, notes: v.notes,
});

export async function addDocument(ctx: AccessContext, input: DocInput, file: DocFile | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const v = docSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const f = checkFile(file);
  return dbx.transaction(async (tx) => {
    const [d] = await tx.insert(schema.businessDocuments).values({ organizationId: ctx.organizationId, ...values(v), ...(f ?? {}), createdBy: ctx.userId }).returning({ id: schema.businessDocuments.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "document.add", entityType: "document", entityId: d!.id, after: { category: v.category, title: v.title, expiresOn: v.expiresOn, sha256: f?.sha256 ?? null } });
    return d!.id;
  });
}

/** Modifie les informations ; un nouveau fichier remplace l'ancien (sinon il est gardé). */
export async function updateDocument(ctx: AccessContext, id: string, input: DocInput, file: DocFile | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const d = await load(ctx, id, dbx);
  if (d.archivedAt) throw new DocError("Document archivé : il ne se modifie plus.");
  const v = docSchema.parse(input);
  if (v.establishmentId !== d.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  const f = checkFile(file);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.businessDocuments).set({ ...values(v), ...(f ?? {}) }).where(eq(schema.businessDocuments.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "document.update", entityType: "document", entityId: id, before: { expiresOn: d.expiresOn, sha256: d.sha256 }, after: { expiresOn: v.expiresOn, sha256: f?.sha256 ?? d.sha256 } });
  });
}

/** Renouvellement : nouvelle version (nouvelle échéance, nouveau fichier) ; l'ancienne est archivée et reste consultable. */
export async function renewDocument(ctx: AccessContext, id: string, input: { issuedOn?: string | null; expiresOn: string; annualCost?: string | null; reference?: string | null }, file: DocFile | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const d = await load(ctx, id, dbx);
  if (d.archivedAt) throw new DocError("Ce document a déjà été renouvelé ou archivé.");
  const v = docSchema.parse({
    establishmentId: d.establishmentId, category: d.category, title: d.title, party: d.party, reference: input.reference ?? d.reference, issuedOn: input.issuedOn ?? null,
    expiresOn: input.expiresOn, reminderDays: d.reminderDays, annualCost: input.annualCost ?? (d.annualCost ? String(Number(d.annualCost)) : null), notes: d.notes,
  });
  if (!v.expiresOn) throw new DocError("Indiquez la nouvelle échéance.");
  if (d.expiresOn && v.expiresOn <= d.expiresOn) throw new DocError("La nouvelle échéance doit être après l'ancienne.");
  const f = checkFile(file);
  return dbx.transaction(async (tx) => {
    // Archivage gardé d'abord (archived_at IS NULL) : deux renouvellements simultanés ne peuvent pas créer deux versions actives.
    const archived = await tx.update(schema.businessDocuments).set({ archivedAt: new Date() })
      .where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId), isNull(schema.businessDocuments.archivedAt)))
      .returning({ id: schema.businessDocuments.id });
    if (!archived.length) throw new DocError("Ce document a déjà été renouvelé ou archivé.");
    const [n] = await tx.insert(schema.businessDocuments).values({ organizationId: ctx.organizationId, ...values(v), ...(f ?? {}), createdBy: ctx.userId }).returning({ id: schema.businessDocuments.id });
    await tx.update(schema.businessDocuments).set({ replacedById: n!.id }).where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "document.renew", entityType: "document", entityId: n!.id, before: { id, expiresOn: d.expiresOn }, after: { expiresOn: v.expiresOn, sha256: f?.sha256 ?? null } });
    return n!.id;
  });
}

export async function setDocumentArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const d = await load(ctx, id, dbx);
  if (!archived && d.replacedById) throw new DocError("Ce document a été remplacé par une version plus récente.");
  await dbx.update(schema.businessDocuments).set({ archivedAt: archived ? new Date() : null }).where(eq(schema.businessDocuments.id, id));
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: archived ? "document.archive" : "document.restore", entityType: "document", entityId: id });
}

const listCols = {
  id: schema.businessDocuments.id, establishmentId: schema.businessDocuments.establishmentId, category: schema.businessDocuments.category, title: schema.businessDocuments.title,
  party: schema.businessDocuments.party, reference: schema.businessDocuments.reference, issuedOn: schema.businessDocuments.issuedOn, expiresOn: schema.businessDocuments.expiresOn,
  reminderDays: schema.businessDocuments.reminderDays, annualCost: schema.businessDocuments.annualCost, notes: schema.businessDocuments.notes, fileName: schema.businessDocuments.fileName,
  mime: schema.businessDocuments.mime, size: schema.businessDocuments.size, archivedAt: schema.businessDocuments.archivedAt, replacedById: schema.businessDocuments.replacedById,
  createdAt: schema.businessDocuments.createdAt, establishment: schema.establishments.name,
};

export async function listDocuments(ctx: AccessContext, opts: { selection: string | "all"; category?: string | null; archived?: boolean }, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.view");
  const ids = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ids.length) return { rows: [], counts: { expired: 0, soon: 0, total: 0 } };
  const rows = await dbx.select(listCols).from(schema.businessDocuments).innerJoin(schema.establishments, eq(schema.establishments.id, schema.businessDocuments.establishmentId))
    .where(and(eq(schema.businessDocuments.organizationId, ctx.organizationId), inArray(schema.businessDocuments.establishmentId, ids),
      opts.archived ? sql`${schema.businessDocuments.archivedAt} IS NOT NULL` : isNull(schema.businessDocuments.archivedAt),
      opts.category && isDocCategory(opts.category) ? eq(schema.businessDocuments.category, opts.category) : undefined))
    .orderBy(sql`${schema.businessDocuments.expiresOn} ASC NULLS LAST`, asc(schema.businessDocuments.title));
  const withDue = rows.map((r) => ({ ...r, due: dueState(r.expiresOn, r.reminderDays, today) }));
  return {
    rows: withDue,
    counts: { expired: opts.archived ? 0 : withDue.filter((r) => r.due.state === "expired").length, soon: opts.archived ? 0 : withDue.filter((r) => r.due.state === "soon").length, total: withDue.length },
  };
}

export async function getDocument(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.view");
  const d = await load(ctx, id, dbx);
  const history = await dbx.select({ id: schema.businessDocuments.id, expiresOn: schema.businessDocuments.expiresOn, issuedOn: schema.businessDocuments.issuedOn, fileName: schema.businessDocuments.fileName, archivedAt: schema.businessDocuments.archivedAt })
    .from(schema.businessDocuments).where(and(eq(schema.businessDocuments.organizationId, ctx.organizationId), eq(schema.businessDocuments.replacedById, id)));
  const { data: _data, ...meta } = d;
  return { ...meta, due: dueState(d.expiresOn, d.reminderDays, today), previous: history };
}

export async function readDocumentFile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.view");
  const d = await load(ctx, id, dbx);
  if (!d.data || !d.mime || !d.fileName) throw new DocError("Aucun fichier joint.");
  return { data: d.data, mime: d.mime, fileName: d.fileName };
}

/** Échéances à signaler (centre d'alertes) : dépassées ou dans le délai de rappel. */
export async function dueDocuments(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  if (!establishmentIds.length) return [];
  const rows = await dbx.select(listCols).from(schema.businessDocuments).innerJoin(schema.establishments, eq(schema.establishments.id, schema.businessDocuments.establishmentId))
    .where(and(eq(schema.businessDocuments.organizationId, ctx.organizationId), inArray(schema.businessDocuments.establishmentId, establishmentIds), isNull(schema.businessDocuments.archivedAt), sql`${schema.businessDocuments.expiresOn} IS NOT NULL`))
    .orderBy(asc(schema.businessDocuments.expiresOn));
  return rows.map((r) => ({ ...r, due: dueState(r.expiresOn, r.reminderDays, today) })).filter((r) => r.due.state === "expired" || r.due.state === "soon");
}
