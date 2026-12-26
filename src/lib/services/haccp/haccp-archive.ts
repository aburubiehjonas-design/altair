/**
 * HX-22 (v0.612) : supprimer un établissement n'efface plus ses registres HACCP sans trace côté ALTAIR.
 *
 * Choix (minimum sûr) : juste avant l'effacement, dans la MÊME transaction, ALTAIR fige le dossier HACCP complet de
 * l'établissement (même PDF que celui remis au contrôleur : relevés, réceptions, nettoyage, actions correctives, jours
 * incomplets…) par tranches de 6 mois depuis sa création, et le range dans `haccp_establishment_archives` (ajout seul,
 * empreinte SHA-256, sans clé vers l'établissement qui disparaît). Les archives restent consultables en lecture seule
 * (HACCP › Archives) par ceux qui voient tous les établissements. Une tranche trop remplie pour un seul dossier est
 * coupée en deux (C01-205). Si un dossier ne peut pas être produit, la suppression est refusée : rien n'est effacé.
 * Un PDF importé d'un autre logiciel et gardé tel quel (aucune ligne lue) est rangé lui aussi (C01-204) : le dossier n'en
 * cite que le nom.
 * L'empreinte des PDF scellés déjà remis est gardée aussi (C01-265) : le contrôleur peut toujours vérifier le sien.
 * Les tranches sans aucun enregistrement HACCP ne produisent pas de PDF vide.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DossierTooLargeError, HaccpError } from "@/lib/haccp/errors";
import type { Period } from "@/lib/finance";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { DOSSIER_MAX_ROWS } from "@/lib/services/haccp/haccp-dossier-commun";

const CHUNK_DAYS = 182;
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Tables de registres HACCP regardées pour savoir si une tranche contient quelque chose (colonne de date, timestamptz). */
const PROBES: { table: string; col: string }[] = [
  { table: "temperature_readings", col: "read_at" },
  { table: "cleaning_records", col: "done_at" },
  { table: "reception_controls", col: "received_at" },
  { table: "checklist_runs", col: "done_at" },
  { table: "oil_checks", col: "checked_at" },
  { table: "product_temperatures", col: "start_at" },
  { table: "trace_labels", col: "taken_at" },
  { table: "kitchen_labels", col: "produced_at" },
  { table: "haccp_corrective_actions", col: "detected_at" },
  { table: "thermometer_checks", col: "checked_at" },
  { table: "haccp_imported_records", col: "occurred_at" },
];
/** C01-024 : registres tenus au jour (colonne date) : sans eux, un site suivi seulement par ses prestataires perdait tout. */
const DAY_PROBES = ["pest_control_visits", "lab_visits"];

/** Un jour de plus à la fin : une saisie faite avant 4 h le lendemain appartient à la dernière journée HACCP. */
async function hasRecords(tx: DB, establishmentId: string, from: string, to: string): Promise<boolean> {
  const parts = PROBES.map(
    (p) =>
      sql`EXISTS (SELECT 1 FROM ${sql.identifier(p.table)} WHERE establishment_id = ${establishmentId} AND (${sql.identifier(p.col)} AT TIME ZONE 'Europe/Paris')::date BETWEEN ${from}::date AND ${to}::date + 1)`,
  );
  for (const t of DAY_PROBES)
    parts.push(
      sql`EXISTS (SELECT 1 FROM ${sql.identifier(t)} WHERE establishment_id = ${establishmentId} AND visit_on BETWEEN ${from}::date AND ${to}::date)`,
    );
  const r = await tx.execute(sql`SELECT (${sql.join(parts, sql` OR `)}) AS any`);
  return !!(r.rows[0] as { any: boolean } | undefined)?.any;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Dossiers d'une tranche, dans l'ordre : coupée en deux tant qu'un seul dossier ne peut pas tout contenir. */
async function dossiersOf(
  tx: DB,
  reader: AccessContext,
  establishmentId: string,
  p: Period,
  now: Date,
  maxRows: number,
): Promise<(Period & { bytes: Uint8Array })[]> {
  try {
    return [{ ...p, bytes: (await haccpDossier(reader, establishmentId, p, now, tx, maxRows)).bytes }];
  } catch (err) {
    if (!(err instanceof DossierTooLargeError) || p.from >= p.to) throw err;
    const half = addDays(p.from, Math.floor((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 / 2));
    const part = (x: Period) => dossiersOf(tx, reader, establishmentId, x, now, maxRows);
    return [...(await part({ from: p.from, to: half })), ...(await part({ from: addDays(half, 1), to: p.to }))];
  }
}

/**
 * Fige les dossiers HACCP des établissements avant leur effacement. À appeler dans la transaction de suppression, après
 * les contrôles de droits (propriétaire avec accès complet). Renvoie le nombre de PDF gardés.
 */
export async function archiveHaccpBeforePurge(
  tx: DB,
  ctx: AccessContext,
  establishmentIds: string[],
  now: Date = new Date(),
  maxRows = DOSSIER_MAX_ROWS,
): Promise<number> {
  if (!establishmentIds.length) return 0;
  if (establishmentIds.some((id) => !UUID.test(id)))
    throw new HaccpError("Identifiant invalide : rien n'a été effacé.");
  // Lecture du dossier pour le compte de l'auteur de la suppression (déjà vérifié : propriétaire, accès complet).
  const reader: AccessContext = { ...ctx, establishmentIds: null, role: "owner", permissions: null };
  const ests = await tx
    .select({
      id: schema.establishments.id,
      name: schema.establishments.name,
      createdAt: schema.establishments.createdAt,
    })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        inArray(schema.establishments.id, establishmentIds),
      ),
    );
  const today = parisDay(now);
  let n = 0;
  const keep = async (e: { id: string; name: string }, label: string, p: Period, bytes: Uint8Array) => {
    const buf = Buffer.from(bytes);
    await tx.insert(schema.haccpEstablishmentArchives).values({
      organizationId: ctx.organizationId,
      sourceEstablishmentId: e.id,
      establishmentName: label,
      periodFrom: p.from,
      periodTo: p.to,
      pdf: buf,
      sha256: createHash("sha256").update(buf).digest("hex"),
      createdBy: ctx.userId,
    });
    n++;
  };
  for (const e of ests) {
    const X = schema.haccpSealedExports;
    const seals = await tx
      .select()
      .from(X)
      .where(and(eq(X.organizationId, ctx.organizationId), eq(X.establishmentId, e.id), isNotNull(X.sha256)));
    for (let i = 0; i < seals.length; i += 500)
      await tx.insert(schema.haccpSealedArchives).values(
        seals.slice(i, i + 500).map((s) => ({
          organizationId: ctx.organizationId,
          sourceEstablishmentId: e.id,
          establishmentName: e.name,
          kind: s.kind,
          periodFrom: s.periodFrom,
          periodTo: s.periodTo,
          verifyToken: s.verifyToken,
          sha256: s.sha256!,
          bytes: s.bytes,
          sealedAt: s.createdAt,
        })),
      );
    // Un historique importé peut précéder la création de l'établissement dans ALTAIR.
    const I = schema.haccpImportedRecords;
    const [old] = await tx
      .select({ day: sql<string | null>`min((${I.occurredAt} AT TIME ZONE 'Europe/Paris')::date)::text` })
      .from(I)
      .where(and(eq(I.organizationId, ctx.organizationId), eq(I.establishmentId, e.id), isNull(I.cancelledAt)));
    // C01-110 : un passage de prestataire se saisit à sa vraie date, parfois avant l'arrivée dans ALTAIR.
    const visits = await tx.execute<{ day: string | null }>(
      sql`SELECT least(${sql.join(
        DAY_PROBES.map((t) => sql`(SELECT min(visit_on) FROM ${sql.identifier(t)} WHERE establishment_id = ${e.id})`),
        sql`, `,
      )})::text AS day`,
    );
    // Huit jours avant : une étiquette se date jusqu'à 7 jours en arrière, et avant 4 h c'est la journée HACCP d'avant.
    const created = addDays(parisDay(e.createdAt), -8);
    const first = [created, old?.day, visits.rows[0]?.day].filter((d): d is string => !!d).sort()[0]!;
    for (let from = first; from <= today; from = addDays(from, CHUNK_DAYS + 1)) {
      const to = addDays(from, CHUNK_DAYS) < today ? addDays(from, CHUNK_DAYS) : today;
      if (!ISO.test(from) || !ISO.test(to)) continue;
      if (!(await hasRecords(tx, e.id, from, to))) continue;
      let parts: Awaited<ReturnType<typeof dossiersOf>>;
      try {
        parts = await dossiersOf(tx, reader, e.id, { from, to }, now, maxRows);
      } catch (err) {
        throw new HaccpError(
          `Archive HACCP de « ${e.name} » impossible (${from} → ${to}) : ${(err as Error).message} Rien n'a été effacé.`,
        );
      }
      for (const p of parts) await keep(e, e.name, p, p.bytes);
    }
    // PDF importés gardés tels quels : un fichier à la fois en mémoire (5 Mo chacun au plus).
    const B = schema.haccpImportBatches;
    const documents = await tx
      .select({ id: B.id })
      .from(B)
      .where(
        and(
          eq(B.organizationId, ctx.organizationId),
          eq(B.establishmentId, e.id),
          eq(B.recordCount, 0),
          eq(B.mime, "application/pdf"),
          isNull(B.cancelledAt),
        ),
      )
      .orderBy(B.createdAt);
    for (const { id } of documents) {
      const [d] = await tx.select().from(B).where(eq(B.id, id));
      const imported = parisDay(d!.createdAt);
      const dated = d!.periodFrom && d!.periodTo;
      await keep(
        e,
        `${e.name} · fichier importé « ${d!.fileName} »${dated ? "" : ", dates non lues, importé le"}`,
        dated ? { from: d!.periodFrom!, to: d!.periodTo! } : { from: imported, to: imported },
        d!.file,
      );
    }
  }
  return n;
}

/** Les archives sont réservées à ceux qui voient tous les établissements (l'établissement n'existe plus). */
function assertArchiveReader(ctx: AccessContext) {
  assertPermission(ctx, "haccp.view");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
}

export async function listHaccpArchives(ctx: AccessContext, dbx: DB = defaultDb) {
  assertArchiveReader(ctx);
  const A = schema.haccpEstablishmentArchives;
  return dbx
    .select({
      id: A.id,
      sourceEstablishmentId: A.sourceEstablishmentId,
      establishmentName: A.establishmentName,
      bytes: sql<number>`octet_length(${A.pdf})`,
      periodFrom: A.periodFrom,
      periodTo: A.periodTo,
      sha256: A.sha256,
      createdAt: A.createdAt,
    })
    .from(A)
    .where(eq(A.organizationId, ctx.organizationId))
    .orderBy(desc(A.createdAt), A.establishmentName, A.periodFrom);
}

export async function haccpArchivePdf(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertArchiveReader(ctx);
  if (!UUID.test(id)) throw new HaccpError("Archive introuvable.");
  const A = schema.haccpEstablishmentArchives;
  const [r] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Archive introuvable.");
  return r;
}
