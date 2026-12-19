/**
 * Cahier de liaison numérique (v0.127) : remplace le cahier papier entre le service du midi et celui du soir, entre la salle et la cuisine.
 * - Message horodaté, auteur posé par le serveur, catégorie, équipe visée facultative, photo facultative.
 * - « Lu par » : chaque ouverture de la page marque les messages comme lus pour la personne.
 * - Un message « à traiter » se clôt avec ce qui a été fait (qui, quand) ; un message n'est jamais modifié ni supprimé.
 * - Audit : l'écriture et la clôture sont tracées (sans recopier la photo).
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as LogbookError } from "@/lib/haccp/errors";
import { LOGBOOK_CATEGORIES, type LogbookCategory } from "@/lib/ops/service";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";

export { LogbookError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export const logbookSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  body: z.string().trim().min(2, "Écrivez le message").max(2000, "2 000 caractères au maximum"),
  category: z.enum(LOGBOOK_CATEGORIES.map((c) => c.code) as [LogbookCategory, ...LogbookCategory[]]).default("info"),
  team: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => v || null),
  important: z.boolean().default(false),
});

export async function postLogbookEntry(
  ctx: AccessContext,
  input: z.input<typeof logbookSchema>,
  photo: Uint8Array | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "logbook.use");
  const d = logbookSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const p = proofPhoto(photo);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.logbookEntries)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        body: d.body,
        category: d.category,
        team: d.team,
        important: d.important,
        photo: p?.data ?? null,
        photoMime: p?.mime ?? null,
        authorId: ctx.userId,
      })
      .returning({ id: schema.logbookEntries.id, createdAt: schema.logbookEntries.createdAt });
    await tx.insert(schema.logbookReads).values({ entryId: row!.id, userId: ctx.userId }).onConflictDoNothing();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "logbook.post",
      entityType: "logbook_entry",
      entityId: row!.id,
      after: { ...d, photo: !!p },
    });
    return row!;
  });
}

/** Messages d'une période (jours de Paris), les plus récents d'abord, avec qui les a lus. */
export async function listLogbook(
  ctx: AccessContext,
  establishmentId: string,
  opts: { from: string; to: string; openOnly?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "logbook.use");
  await requireEstablishment(ctx, establishmentId, dbx);
  const l = schema.logbookEntries;
  const author = alias(schema.users, "author"),
    doer = alias(schema.users, "doer");
  const rows = await dbx
    .select({
      id: l.id,
      body: l.body,
      category: l.category,
      team: l.team,
      important: l.important,
      createdAt: l.createdAt,
      authorId: l.authorId,
      hasPhoto: sql<boolean>`${l.photo} IS NOT NULL`,
      doneAt: l.doneAt,
      doneNote: l.doneNote,
      author: author.displayName,
      doneBy: doer.displayName,
    })
    .from(l)
    .innerJoin(author, eq(author.id, l.authorId))
    .leftJoin(doer, eq(doer.id, l.doneBy))
    .where(
      and(
        eq(l.organizationId, ctx.organizationId),
        eq(l.establishmentId, establishmentId),
        sql`(${l.createdAt} AT TIME ZONE 'Europe/Paris')::date BETWEEN ${opts.from}::date AND ${opts.to}::date`,
        opts.openOnly ? sql`${l.category} = 'a_traiter' AND ${l.doneAt} IS NULL` : undefined,
      ),
    )
    .orderBy(desc(l.createdAt))
    .limit(500);
  const ids = rows.map((r) => r.id);
  const reads = ids.length
    ? await dbx
        .select({
          entryId: schema.logbookReads.entryId,
          userId: schema.logbookReads.userId,
          name: schema.users.displayName,
        })
        .from(schema.logbookReads)
        .innerJoin(schema.users, eq(schema.users.id, schema.logbookReads.userId))
        .where(inArray(schema.logbookReads.entryId, ids))
    : [];
  return rows.map((r) => {
    const rs = reads.filter((x) => x.entryId === r.id);
    return {
      ...r,
      readBy: rs.filter((x) => x.userId !== r.authorId).map((x) => x.name),
      readByMe: rs.some((x) => x.userId === ctx.userId),
    };
  });
}

/** Marque comme lus pour la personne les messages qu'elle vient d'afficher. */
export async function markLogbookRead(ctx: AccessContext, entryIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "logbook.use");
  const ids = entryIds.filter(isUuid);
  if (!ids.length) return 0;
  const l = schema.logbookEntries;
  const visible = await dbx
    .select({ id: l.id, establishmentId: l.establishmentId })
    .from(l)
    .where(and(eq(l.organizationId, ctx.organizationId), inArray(l.id, ids)));
  const allowed: string[] = [];
  for (const v of visible) {
    try {
      await requireEstablishment(ctx, v.establishmentId, dbx);
      allowed.push(v.id);
    } catch {
      /* hors périmètre : ignoré */
    }
  }
  if (!allowed.length) return 0;
  const r = await dbx
    .insert(schema.logbookReads)
    .values(allowed.map((entryId) => ({ entryId, userId: ctx.userId })))
    .onConflictDoNothing();
  return r.rowCount ?? 0;
}

/** Clôt un message « à traiter » avec ce qui a été fait. */
export async function markLogbookDone(ctx: AccessContext, id: string, note: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "logbook.use");
  const what = note.trim();
  if (what.length < 2) throw new LogbookError("Indiquez ce qui a été fait.");
  if (!isUuid(id)) throw new LogbookError("Message introuvable.", { code: "introuvable" });
  const l = schema.logbookEntries;
  const [e] = await dbx
    .select({ id: l.id, establishmentId: l.establishmentId, category: l.category, doneAt: l.doneAt })
    .from(l)
    .where(and(eq(l.id, id), eq(l.organizationId, ctx.organizationId)));
  if (!e) throw new LogbookError("Message introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  if (e.category !== "a_traiter") throw new LogbookError("Seul un message « À traiter » se clôt.");
  if (e.doneAt) throw new LogbookError("Ce message est déjà traité.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(l)
      .set({ doneAt: new Date(), doneBy: ctx.userId, doneNote: what.slice(0, 500) })
      .where(eq(l.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "logbook.done",
      entityType: "logbook_entry",
      entityId: id,
      after: { doneNote: what },
    });
  });
}

export async function readLogbookPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "logbook.use");
  if (!isUuid(id)) throw new LogbookError("Photo introuvable.", { code: "introuvable" });
  const l = schema.logbookEntries;
  const [r] = await dbx
    .select({ establishmentId: l.establishmentId, photo: l.photo, mime: l.photoMime })
    .from(l)
    .where(and(eq(l.id, id), eq(l.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new LogbookError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}
