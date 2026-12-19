/**
 * Boîte à idées (v0.34.0) : idées, problèmes et questions envoyés depuis n'importe quel écran, votes, commentaires,
 * statuts visibles, notifications (cloche et e-mail) aux auteurs et votants, fusion des doublons, crédit aux contributeurs.
 * Visibilité : idées et questions visibles par toute l'organisation ; un problème seulement par son auteur et la direction.
 * Lot 2 (v0.38.0) : feuille de route dans ALTAIR, micro-questions après usage, programme « Testeurs ALTAIR ».
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import { CURRENT_RELEASE } from "@/lib/releases";
import {
  KIND_CODES,
  PULSE_GAP_HOURS,
  RESPONSE_DAYS,
  ROADMAP_DELIVERED_DAYS,
  STATUS_CODES,
  contributionLevel,
  contributionPoints,
  moduleForPath,
  moduleLabel,
  moduleOptions,
  pulseModuleFor,
  rankSimilar,
  safePagePath,
  statusDef,
  type FeedbackStatus,
} from "@/lib/feedback/rules";
import { feedbackStatusMail } from "@/lib/mail/messages";
import { sniffMime } from "@/lib/services/team/employee-space";
import { writeAudit } from "@/lib/services/core/audit";
import { isPlatformAdminInTestOrg } from "@/lib/services/platform/platform";
import { dispatchNotification, type NotificationInput } from "@/lib/services/core/notification-center";
import { DomainError } from "@/lib/errors";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export class FeedbackError extends DomainError {}

const MAX_SCREENSHOT = 5 * 1024 * 1024;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const F = schema.feedbackItems;

const canManage = (ctx: AccessContext) => hasPermission(ctx, "feedback.manage");
/** Ce que la personne peut voir : tout pour la direction, sinon tout sauf les problèmes des autres. */
const visibleTo = (ctx: AccessContext) =>
  canManage(ctx) ? sql`true` : sql`(${F.kind} <> 'probleme' OR ${F.authorId} = ${ctx.userId})`;

/* ──────────────── Envoi ──────────────── */

export const submitSchema = z.object({
  kind: z.enum(KIND_CODES, { message: "Choisissez : idée, problème ou question" }),
  title: z
    .string()
    .trim()
    .min(5, "Le titre doit faire au moins 5 caractères")
    .max(140, "Titre : 140 caractères au plus"),
  body: optText(4000),
  module: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || moduleOptions().some((m) => m.slug === v), "Module inconnu"),
  pagePath: z
    .string()
    .optional()
    .nullable()
    .transform((v) => safePagePath(v)),
});

/** Enregistre un retour avec son contexte ; la direction est prévenue dans la cloche. */
export async function submitFeedback(
  ctx: AccessContext,
  input: z.input<typeof submitSchema>,
  screenshot: Uint8Array | null,
  meta: { userAgent?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "feedback.use");
  const d = submitSchema.parse(input);
  let mime: string | null = null;
  if (screenshot && screenshot.length) {
    if (screenshot.length > MAX_SCREENSHOT) throw new FeedbackError("Capture trop lourde : 5 Mo au maximum.");
    mime = sniffMime(screenshot);
    if (!mime || !mime.startsWith("image/"))
      throw new FeedbackError("La capture doit être une image JPEG, PNG ou WebP.");
  }
  const moduleCode = d.module ?? moduleForPath(d.pagePath);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"feedback:" + ctx.organizationId}))`);
    const [{ next }] = (await tx
      .select({ next: sql<number>`coalesce(max(${F.number}), 0)::int + 1` })
      .from(F)
      .where(eq(F.organizationId, ctx.organizationId))) as [{ next: number }];
    const [row] = await tx
      .insert(F)
      .values({
        organizationId: ctx.organizationId,
        number: next,
        kind: d.kind,
        title: d.title,
        body: d.body,
        module: moduleCode,
        pagePath: d.pagePath,
        appVersion: CURRENT_RELEASE.version,
        authorRole: ctx.role,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
        screenshot: mime ? Buffer.from(screenshot!) : null,
        screenshotMime: mime,
        authorId: ctx.userId,
      })
      .returning({ id: F.id, number: F.number });
    // L'auteur soutient d'office son idée.
    if (d.kind === "idee") await tx.insert(schema.feedbackVotes).values({ feedbackId: row!.id, userId: ctx.userId });
    const [me] = await tx
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.userId));
    const managers = await managerIds(tx, ctx.organizationId);
    await notify(
      tx,
      ctx.organizationId,
      managers.filter((u) => u !== ctx.userId),
      {
        kind: "feedback_nouveau",
        title: `${d.kind === "probleme" ? "Problème signalé" : d.kind === "question" ? "Question" : "Nouvelle idée"} n°${row!.number} : ${d.title}`,
        body: `Envoyé par ${me?.name ?? "un membre de l'équipe"}.`,
        href: `/idees/${row!.id}`,
      },
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.submit",
      entityType: "feedback",
      entityId: row!.id,
      after: { ...d, module: moduleCode, screenshot: !!mime },
    });
    return row!;
  });
}

/* ──────────────── Lecture ──────────────── */

export const listSchema = z.object({
  kind: z.enum(KIND_CODES).optional().catch(undefined),
  status: z
    .union([z.enum(STATUS_CODES), z.literal("ouvertes"), z.literal("toutes")])
    .optional()
    .catch(undefined),
  module: z.string().max(40).optional().catch(undefined),
  sort: z.enum(["votes", "recentes"]).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  mine: z.boolean().optional(),
});

const voteCount = sql<number>`(select count(*)::int from ${schema.feedbackVotes} v where v.feedback_id = ${F.id})`;
const commentCount = sql<number>`(select count(*)::int from ${schema.feedbackComments} c where c.feedback_id = ${F.id} and c.kind in ('commentaire', 'reponse'))`;

/** Tableau des idées : filtres, tri par votes ou par date, ma voix. Les idées fusionnées n'apparaissent plus. */
export async function listFeedback(ctx: AccessContext, input: z.input<typeof listSchema> = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const f = listSchema.parse(input);
  const conds = [eq(F.organizationId, ctx.organizationId), isNull(F.mergedIntoId), visibleTo(ctx)];
  if (f.kind) conds.push(eq(F.kind, f.kind));
  if (f.status === "ouvertes" || !f.status) conds.push(sql`${F.status} NOT IN ('livree', 'pas_maintenant')`);
  else if (f.status !== "toutes") conds.push(eq(F.status, f.status));
  if (f.module) conds.push(eq(F.module, f.module));
  if (f.mine)
    conds.push(
      sql`(${F.authorId} = ${ctx.userId} OR exists (select 1 from ${schema.feedbackVotes} v where v.feedback_id = ${F.id} and v.user_id = ${ctx.userId}))`,
    );
  if (f.q)
    conds.push(
      sql`(${F.title} ILIKE ${"%" + f.q.replace(/[%_\\]/g, "\\$&") + "%"} OR ${F.body} ILIKE ${"%" + f.q.replace(/[%_\\]/g, "\\$&") + "%"} OR ${F.number}::text = ${f.q.replace(/^n°?\s*/i, "")})`,
    );
  const rows = await dbx
    .select({
      id: F.id,
      number: F.number,
      kind: F.kind,
      title: F.title,
      module: F.module,
      status: F.status,
      statusNote: F.statusNote,
      createdAt: F.createdAt,
      authorName: schema.users.displayName,
      authorId: F.authorId,
      votes: voteCount,
      comments: commentCount,
      myVote: sql<boolean>`exists (select 1 from ${schema.feedbackVotes} v where v.feedback_id = ${F.id} and v.user_id = ${ctx.userId})`,
    })
    .from(F)
    .innerJoin(schema.users, eq(schema.users.id, F.authorId))
    .where(and(...conds))
    .orderBy(...(f.sort === "recentes" ? [desc(F.createdAt)] : [desc(voteCount), desc(F.createdAt)]))
    .limit(200);
  return rows.map((r) => ({ ...r, votes: Number(r.votes), comments: Number(r.comments) }));
}

/** Compteurs par statut pour les onglets du tableau (mêmes règles de visibilité). */
export async function feedbackCounts(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const rows = await dbx
    .select({ status: F.status, n: sql<number>`count(*)::int` })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), isNull(F.mergedIntoId), visibleTo(ctx)))
    .groupBy(F.status);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])) as Partial<Record<FeedbackStatus, number>>;
}

/** Idées existantes qui ressemblent au texte saisi : proposées avant l'envoi pour voter plutôt que créer un doublon. */
export async function findSimilar(ctx: AccessContext, text: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const t = text.trim().slice(0, 400);
  if (t.length < 4) return [];
  const rows = await dbx
    .select({
      id: F.id,
      number: F.number,
      kind: F.kind,
      title: F.title,
      body: F.body,
      status: F.status,
      votes: voteCount,
    })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), isNull(F.mergedIntoId), visibleTo(ctx)))
    .orderBy(desc(F.createdAt))
    .limit(500);
  return rankSimilar(t, rows).map(({ body: _b, ...r }) => ({ ...r, votes: Number(r.votes) }));
}

async function loadItem(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new FeedbackError("Idée introuvable.", { code: "introuvable" });
  const [it] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId), visibleTo(ctx)));
  if (!it) throw new FeedbackError("Idée introuvable.", { code: "introuvable" });
  return it;
}

/** Fiche d'une idée : contexte, votes, fil (commentaires, réponses, statuts), idée qui l'a absorbée le cas échéant. */
export async function getFeedback(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const it = await loadItem(ctx, id, dbx);
  const C = schema.feedbackComments;
  const [author, votes, myVote, thread, mergedInto, merged] = await Promise.all([
    dbx
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, it.authorId))
      .then((r) => r[0]?.name ?? "—"),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.feedbackVotes)
      .where(eq(schema.feedbackVotes.feedbackId, id))
      .then((r) => Number(r[0]?.n ?? 0)),
    dbx
      .select({ u: schema.feedbackVotes.userId })
      .from(schema.feedbackVotes)
      .where(and(eq(schema.feedbackVotes.feedbackId, id), eq(schema.feedbackVotes.userId, ctx.userId)))
      .then((r) => r.length > 0),
    dbx
      .select({
        id: C.id,
        kind: C.kind,
        body: C.body,
        fromStatus: C.fromStatus,
        toStatus: C.toStatus,
        createdAt: C.createdAt,
        userName: schema.users.displayName,
        userId: C.userId,
      })
      .from(C)
      .innerJoin(schema.users, eq(schema.users.id, C.userId))
      .where(eq(C.feedbackId, id))
      .orderBy(asc(C.createdAt)),
    it.mergedIntoId
      ? dbx
          .select({ id: F.id, number: F.number, title: F.title })
          .from(F)
          .where(and(eq(F.id, it.mergedIntoId), visibleTo(ctx)))
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    dbx
      .select({ id: F.id, number: F.number, title: F.title })
      .from(F)
      .where(and(eq(F.mergedIntoId, id), visibleTo(ctx)))
      .orderBy(asc(F.number)),
  ]);
  const { screenshot, ...rest } = it;
  const manage = canManage(ctx);
  return {
    item: { ...rest, hasScreenshot: !!screenshot, userAgent: manage ? rest.userAgent : null },
    // `isMerged` reste vrai même quand l'élément gardé est masqué pour ce lecteur (un problème privé regroupé
    // avant la règle « un problème ne se regroupe pas ») : la fiche est alors fermée sans en dévoiler le titre.
    authorName: author,
    votes,
    myVote,
    thread,
    mergedInto,
    isMerged: !!it.mergedIntoId,
    merged,
    canManage: manage,
    canDelete: (await deleteRight(ctx, it, merged.length, dbx)).allowed,
  };
}

export async function readScreenshot(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const it = await loadItem(ctx, id, dbx);
  if (!it.screenshot || !it.screenshotMime) throw new FeedbackError("Pas de capture.");
  return { data: it.screenshot, mime: it.screenshotMime };
}

/* ──────────────── Votes et commentaires ──────────────── */

/** Ajoute ou retire ma voix. Renvoie le nouvel état. */
export async function toggleVote(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const it = await loadItem(ctx, id, dbx);
  if (it.mergedIntoId) throw new FeedbackError("Cette idée a été regroupée avec une autre : votez sur celle-ci.");
  if (it.kind === "probleme") throw new FeedbackError("On ne vote pas sur un problème : il est traité directement.");
  const V = schema.feedbackVotes;
  return dbx.transaction(async (tx) => {
    const del = await tx
      .delete(V)
      .where(and(eq(V.feedbackId, id), eq(V.userId, ctx.userId)))
      .returning();
    const voted = !del.length;
    if (voted) await tx.insert(V).values({ feedbackId: id, userId: ctx.userId }).onConflictDoNothing();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.vote",
      entityType: "feedback",
      entityId: id,
      after: { voted },
    });
    return { voted };
  });
}

export const commentSchema = z.object({
  body: z.string().trim().min(2, "Commentaire trop court").max(2000, "2 000 caractères au plus"),
});

/** Commentaire ; celui de la direction compte comme réponse officielle (et comme première réponse). L'auteur est prévenu. */
export async function addComment(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof commentSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "feedback.use");
  const d = commentSchema.parse(input);
  const it = await loadItem(ctx, id, dbx);
  const official = canManage(ctx);
  return dbx.transaction(async (tx) => {
    const [c] = await tx
      .insert(schema.feedbackComments)
      .values({
        organizationId: ctx.organizationId,
        feedbackId: id,
        userId: ctx.userId,
        kind: official ? "reponse" : "commentaire",
        body: d.body,
      })
      .returning();
    if (official && !it.firstResponseAt) await tx.update(F).set({ firstResponseAt: new Date() }).where(eq(F.id, id));
    const [me] = await tx
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.userId));
    const to = official ? [it.authorId] : [it.authorId, ...(await managerIds(tx, ctx.organizationId))];
    await notify(
      tx,
      ctx.organizationId,
      [...new Set(to)].filter((u) => u !== ctx.userId),
      {
        kind: official ? "feedback_reponse" : "feedback_commentaire",
        title: `${official ? "Réponse de la direction" : `Commentaire de ${me?.name ?? "l'équipe"}`} sur n°${it.number} : ${it.title}`,
        body: d.body.slice(0, 200),
        href: `/idees/${id}`,
      },
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.comment",
      entityType: "feedback",
      entityId: id,
      after: { official },
    });
    return c!;
  });
}

/* ──────────────── Gestion (direction) ──────────────── */

export const statusSchema = z.object({
  status: z.enum(STATUS_CODES, { message: "Statut inconnu" }),
  note: optText(1000),
  releaseVersion: z
    .string()
    .trim()
    .max(20)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d+\.\d+\.\d+$/.test(v), "Version au format 0.34.0"),
});

/** Change le statut avec un mot d'explication ; auteur et votants sont prévenus (cloche + e-mail si la boîte est configurée). */
export async function setFeedbackStatus(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof statusSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "feedback.manage");
  const d = statusSchema.parse(input);
  const before = await loadItem(ctx, id, dbx);
  if (before.mergedIntoId)
    throw new FeedbackError("Cette idée est regroupée avec une autre : changez le statut de l'idée gardée.");
  if (d.status === "pas_maintenant" && !d.note)
    throw new FeedbackError("Expliquez en une phrase pourquoi ce n'est pas pour l'instant.");
  if (d.status === before.status && !d.note && d.releaseVersion === before.releaseVersion)
    throw new FeedbackError("Rien n'a changé.");
  const delivered = d.status === "livree";
  const now = new Date();
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(F)
      .set({
        status: d.status,
        statusNote: d.note,
        statusChangedAt: d.status !== before.status ? now : before.statusChangedAt,
        releaseVersion: delivered
          ? (d.releaseVersion ?? before.releaseVersion ?? CURRENT_RELEASE.version)
          : before.releaseVersion,
        deliveredAt: delivered ? (before.deliveredAt ?? now) : null,
        firstResponseAt: before.firstResponseAt ?? now,
      })
      .where(eq(F.id, id))
      .returning();
    await tx.insert(schema.feedbackComments).values({
      organizationId: ctx.organizationId,
      feedbackId: id,
      userId: ctx.userId,
      kind: "statut",
      body: d.note,
      fromStatus: before.status,
      toStatus: d.status,
    });
    if (d.status !== before.status) await notifyFollowers(tx, ctx, row!, d.note);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.status",
      entityType: "feedback",
      entityId: id,
      before: { status: before.status },
      after: { status: d.status, note: d.note },
    });
    return row!;
  });
}

/** Regroupe un doublon dans l'idée gardée : voix transférées (sans double compte), doublon masqué du tableau, son auteur prévenu. */
export async function mergeFeedback(ctx: AccessContext, duplicateId: string, keepNumber: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.manage");
  const dup = await loadItem(ctx, duplicateId, dbx);
  if (!Number.isInteger(keepNumber) || keepNumber < 1)
    throw new FeedbackError("Indiquez le numéro de l'idée à garder.");
  const [keep] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.number, keepNumber)));
  if (!keep) throw new FeedbackError(`Aucune idée n°${keepNumber}.`);
  if (keep.id === dup.id) throw new FeedbackError("Une idée ne peut pas être regroupée avec elle-même.");
  if (keep.mergedIntoId)
    throw new FeedbackError(`L'idée n°${keepNumber} est elle-même regroupée : choisissez l'idée gardée.`);
  if (dup.mergedIntoId) throw new FeedbackError("Cette idée est déjà regroupée.");
  // Un problème n'est visible que par son auteur et la direction : son titre ne doit pas apparaître dans le fil d'une autre fiche.
  if (dup.kind === "probleme" || keep.kind === "probleme")
    throw new FeedbackError("Un problème ne se regroupe pas : il reste privé et se traite directement.");
  return dbx.transaction(async (tx) => {
    const V = schema.feedbackVotes;
    const voters = await tx.select({ u: V.userId }).from(V).where(eq(V.feedbackId, dup.id));
    const ids = [...new Set([...voters.map((v) => v.u), ...(dup.kind === "idee" ? [dup.authorId] : [])])];
    if (ids.length && keep.kind !== "probleme")
      await tx
        .insert(V)
        .values(ids.map((u) => ({ feedbackId: keep.id, userId: u })))
        .onConflictDoNothing();
    await tx.delete(V).where(eq(V.feedbackId, dup.id));
    // Les doublons déjà regroupés dans celui-ci suivent.
    await tx.update(F).set({ mergedIntoId: keep.id }).where(eq(F.mergedIntoId, dup.id));
    await tx
      .update(F)
      .set({ mergedIntoId: keep.id, firstResponseAt: dup.firstResponseAt ?? new Date() })
      .where(eq(F.id, dup.id));
    await tx.insert(schema.feedbackComments).values([
      {
        organizationId: ctx.organizationId,
        feedbackId: dup.id,
        userId: ctx.userId,
        kind: "fusion",
        body: `Regroupée avec l'idée n°${keep.number} : ${keep.title}`,
      },
      {
        organizationId: ctx.organizationId,
        feedbackId: keep.id,
        userId: ctx.userId,
        kind: "fusion",
        body: `L'idée n°${dup.number} (${dup.title}) a été regroupée ici.`,
      },
    ]);
    await notify(
      tx,
      ctx.organizationId,
      [dup.authorId].filter((u) => u !== ctx.userId),
      {
        kind: "feedback_fusion",
        title: `Votre idée n°${dup.number} rejoint l'idée n°${keep.number}`,
        body: `Elle disait la même chose que « ${keep.title} ». Votre voix y est comptée.`,
        href: `/idees/${keep.id}`,
      },
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.merge",
      entityType: "feedback",
      entityId: dup.id,
      after: { into: keep.id },
    });
    return { keepId: keep.id, movedVotes: ids.length };
  });
}

/**
 * Droit de supprimer une idée :
 * - la direction (feedback.manage : propriétaire, administrateur, directeur) supprime toute idée de l'organisation où elle
 *   est connectée (jamais d'une autre : filtre organization_id) ; le super-administrateur de la plateforme (relu en base)
 *   aussi, mais UNIQUEMENT dans une organisation de test (is_test) : dans une organisation cliente, il n'a que les droits
 *   de son rôle (un problème privé d'un client reste invisible pour lui) ;
 * - l'auteur supprime la sienne, sauf si d'autres idées y ont été regroupées (elles portent les voix d'autres personnes).
 */
async function deleteRight(
  ctx: AccessContext,
  it: Pick<typeof F.$inferSelect, "authorId">,
  absorbed: number,
  dbx: DB | Tx,
) {
  if (canManage(ctx) || (await isPlatformAdminInTestOrg(ctx, dbx as DB)))
    return { allowed: true, asAdmin: true } as const;
  if (it.authorId === ctx.userId) {
    if (absorbed > 0)
      return {
        allowed: false,
        asAdmin: false,
        reason: "D'autres idées ont été regroupées dans la vôtre : seule la direction peut la supprimer.",
      } as const;
    return { allowed: true, asAdmin: false } as const;
  }
  return {
    allowed: false,
    asAdmin: false,
    reason: "Seuls l'auteur et la direction peuvent supprimer cette idée.",
  } as const;
}

/** Peut-on afficher le bouton « Supprimer l'idée » ? (même règle que deleteFeedback) */
export async function canDeleteFeedback(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "feedback.use") || !isUuid(id)) return false;
  const admin = canManage(ctx) || (await isPlatformAdminInTestOrg(ctx, dbx));
  const [it] = await dbx
    .select({ authorId: F.authorId })
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId), admin ? sql`true` : visibleTo(ctx)));
  if (!it) return false;
  const [a] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.mergedIntoId, id)));
  return (await deleteRight(ctx, it, Number(a?.n ?? 0), dbx)).allowed;
}

/**
 * Suppression définitive d'une idée (problème ou question), dans une seule transaction :
 * votes et commentaires (cascade), capture (dans la ligne), idées regroupées dedans (leurs voix y avaient été transférées :
 * sans cela elles réapparaîtraient comme idées ouvertes, sans voix), notifications qui pointent vers elles.
 * Le journal d'audit garde la trace.
 */
export async function deleteFeedback(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  if (!isUuid(id)) throw new FeedbackError("Idée introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const admin = canManage(ctx) || (await isPlatformAdminInTestOrg(ctx, tx));
    // La direction (et le super-administrateur dans une organisation de test) voit toute l'organisation ; les autres selon les règles de visibilité.
    const [it] = await tx
      .select()
      .from(F)
      .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId), admin ? sql`true` : visibleTo(ctx)))
      .for("update");
    if (!it) throw new FeedbackError("Idée introuvable.", { code: "introuvable" });
    const absorbed = await tx
      .select({ id: F.id, number: F.number, title: F.title })
      .from(F)
      .where(and(eq(F.organizationId, ctx.organizationId), eq(F.mergedIntoId, id)));
    const right = await deleteRight(ctx, it, absorbed.length, tx);
    if (!right.allowed) throw new FeedbackError(right.reason);
    const [votes] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.feedbackVotes)
      .where(eq(schema.feedbackVotes.feedbackId, id));
    const [comments] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.feedbackComments)
      .where(eq(schema.feedbackComments.feedbackId, id));
    const ids = [id, ...absorbed.map((a) => a.id)];
    // Les idées regroupées d'abord (sinon ON DELETE SET NULL les ferait réapparaître), puis l'idée elle-même.
    if (absorbed.length)
      await tx.delete(F).where(
        and(
          eq(F.organizationId, ctx.organizationId),
          inArray(
            F.id,
            absorbed.map((a) => a.id),
          ),
        ),
      );
    const del = await tx
      .delete(F)
      .where(and(eq(F.organizationId, ctx.organizationId), eq(F.id, id)))
      .returning({ id: F.id });
    if (!del.length) throw new FeedbackError("Suppression impossible : rien n'a été effacé.");
    // Plus de lien mort dans la cloche.
    await tx.delete(schema.notifications).where(
      and(
        eq(schema.notifications.organizationId, ctx.organizationId),
        inArray(
          schema.notifications.href,
          ids.map((x) => `/idees/${x}`),
        ),
      ),
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.delete",
      entityType: "feedback",
      entityId: id,
      before: {
        number: it.number,
        title: it.title,
        kind: it.kind,
        status: it.status,
        authorId: it.authorId,
        votes: Number(votes?.n ?? 0),
        comments: Number(comments?.n ?? 0),
        screenshot: !!it.screenshot,
        merged: absorbed.map((a) => a.number),
      },
      after: { by: right.asAdmin ? "direction" : "auteur" },
    });
    return { number: it.number, title: it.title, mergedDeleted: absorbed.length };
  });
}

/** File de tri de la direction : retours sans réponse (les plus anciens d'abord) et ceux qui dépassent le délai promis. */
export async function triageQueue(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.manage");
  const rows = await dbx
    .select({
      id: F.id,
      number: F.number,
      kind: F.kind,
      title: F.title,
      module: F.module,
      status: F.status,
      createdAt: F.createdAt,
      authorName: schema.users.displayName,
      votes: voteCount,
      hasScreenshot: sql<boolean>`${F.screenshot} IS NOT NULL`,
    })
    .from(F)
    .innerJoin(schema.users, eq(schema.users.id, F.authorId))
    .where(and(eq(F.organizationId, ctx.organizationId), isNull(F.mergedIntoId), isNull(F.firstResponseAt)))
    .orderBy(asc(F.createdAt));
  const limit = now.getTime() - RESPONSE_DAYS * 864e5;
  return rows.map((r) => ({ ...r, votes: Number(r.votes), late: r.createdAt.getTime() < limit }));
}

/** Nombre de retours sans réponse depuis plus de RESPONSE_DAYS jours (pour les alertes). */
export async function lateFeedbackCount(organizationId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(F)
    .where(
      and(
        eq(F.organizationId, organizationId),
        isNull(F.mergedIntoId),
        isNull(F.firstResponseAt),
        sql`${F.createdAt} < ${new Date(now.getTime() - RESPONSE_DAYS * 864e5)}`,
      ),
    );
  return Number(r?.n ?? 0);
}

/** Idées livrées (page Nouveautés) : les plus récentes d'abord, avec l'auteur et le nombre de soutiens. */
export async function deliveredIdeas(ctx: AccessContext, limit = 30, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const rows = await dbx
    .select({
      id: F.id,
      number: F.number,
      title: F.title,
      releaseVersion: F.releaseVersion,
      deliveredAt: F.deliveredAt,
      statusNote: F.statusNote,
      authorName: schema.users.displayName,
      votes: voteCount,
    })
    .from(F)
    .innerJoin(schema.users, eq(schema.users.id, F.authorId))
    .where(
      and(eq(F.organizationId, ctx.organizationId), eq(F.status, "livree"), isNull(F.mergedIntoId), visibleTo(ctx)),
    )
    .orderBy(desc(F.deliveredAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, votes: Number(r.votes) }));
}

/* ──────────────── Notifications ──────────────── */

export async function managerIds(dbx: DB | Tx, organizationId: string) {
  const rows = await dbx
    .select({
      u: schema.memberships.userId,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .where(eq(schema.memberships.organizationId, organizationId));
  return rows.filter((r) => hasPermission(memberSubject(r), "feedback.manage")).map((r) => r.u);
}

/** Passe par le centre de notifications (préférences de chaque personne : cloche, e-mail, push, SMS). */
export async function notify(
  dbx: DB | Tx,
  organizationId: string,
  userIds: string[],
  n: { kind: string; title: string; body?: string | null; href?: string | null; email?: NotificationInput["email"] },
) {
  if (!userIds.length) return;
  await dispatchNotification(dbx, organizationId, userIds, { category: n.kind, ...n });
}

/** Auteur et votants (sauf la personne qui agit) : cloche, et e-mail si la boîte d'envoi est configurée. */
async function notifyFollowers(tx: Tx, ctx: AccessContext, it: typeof F.$inferSelect, note: string | null) {
  const V = schema.feedbackVotes;
  const voters = await tx.select({ u: V.userId }).from(V).where(eq(V.feedbackId, it.id));
  const ids = [...new Set([it.authorId, ...voters.map((v) => v.u)])].filter((u) => u !== ctx.userId);
  const st = statusDef(it.status);
  const delivered = it.status === "livree";
  await notify(tx, ctx.organizationId, ids, {
    kind: delivered ? "feedback_livree" : "feedback_statut",
    title: delivered ? `C'est livré : ${it.title}` : `Idée n°${it.number} : ${st.label}`,
    body: note ?? st.promise,
    href: `/idees/${it.id}`,
    email: ({ firstName, cfg }) =>
      feedbackStatusMail({
        firstName,
        number: it.number,
        title: it.title,
        status: st.label,
        note,
        delivered,
        link: `${cfg.appUrl}/idees/${it.id}`,
        sender: cfg.senderName,
      }),
  });
  // Testeurs ALTAIR : invités à essayer dès qu'une idée passe en cours (s'ils ne la suivent pas déjà).
  if (it.status === "en_cours" && it.kind !== "probleme") {
    const T = schema.feedbackTesters;
    const testers = (await tx.select({ u: T.userId }).from(T).where(eq(T.organizationId, ctx.organizationId)))
      .map((t) => t.u)
      .filter((u) => u !== ctx.userId && !ids.includes(u));
    await notify(tx, ctx.organizationId, testers, {
      kind: "feedback_testeurs",
      title: `Testeurs : « ${it.title} » est en cours`,
      body: "Vous êtes parmi les premiers à pouvoir l'essayer. Dites ce que vous en pensez dans les commentaires de l'idée.",
      href: `/idees/${it.id}`,
    });
  }
  return ids.length;
}

export async function unreadNotificationCount(ctx: AccessContext, dbx: DB = defaultDb) {
  const N = schema.notifications;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(N)
    .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), isNull(N.readAt)));
  return Number(r?.n ?? 0);
}

export async function listNotifications(ctx: AccessContext, limit = 50, dbx: DB = defaultDb) {
  const N = schema.notifications;
  return dbx
    .select()
    .from(N)
    .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId)))
    .orderBy(desc(N.createdAt))
    .limit(limit);
}

export async function markNotificationsRead(ctx: AccessContext, dbx: DB = defaultDb) {
  const N = schema.notifications;
  await dbx
    .update(N)
    .set({ readAt: new Date() })
    .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId), isNull(N.readAt)));
}

/** « Tout supprimer » : efface toutes MES notifications de la cloche (jamais celles des autres). Renvoie le nombre effacé. */
export async function clearNotifications(ctx: AccessContext, dbx: DB = defaultDb) {
  const N = schema.notifications;
  return dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(N)
      .where(and(eq(N.organizationId, ctx.organizationId), eq(N.userId, ctx.userId)))
      .returning({ id: N.id });
    if (gone.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "notification.clear_all",
        entityType: "notification",
        entityId: ctx.userId,
        after: { count: gone.length },
      });
    return gone.length;
  });
}

/* ──────────────── Feuille de route ──────────────── */

/** Feuille de route interne : idées et questions prévues, en cours et livrées depuis ROADMAP_DELIVERED_DAYS jours (jamais les problèmes). */
export async function roadmap(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const since = new Date(now.getTime() - ROADMAP_DELIVERED_DAYS * 864e5);
  const rows = await dbx
    .select({
      id: F.id,
      number: F.number,
      title: F.title,
      module: F.module,
      status: F.status,
      statusNote: F.statusNote,
      releaseVersion: F.releaseVersion,
      statusChangedAt: F.statusChangedAt,
      deliveredAt: F.deliveredAt,
      createdAt: F.createdAt,
      authorName: schema.users.displayName,
      votes: voteCount,
      myVote: sql<boolean>`exists (select 1 from ${schema.feedbackVotes} v where v.feedback_id = ${F.id} and v.user_id = ${ctx.userId})`,
    })
    .from(F)
    .innerJoin(schema.users, eq(schema.users.id, F.authorId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        isNull(F.mergedIntoId),
        sql`${F.kind} <> 'probleme'`,
        sql`(${F.status} IN ('prevue', 'en_cours') OR (${F.status} = 'livree' AND ${F.deliveredAt} >= ${since}))`,
      ),
    )
    .orderBy(desc(voteCount), desc(F.createdAt))
    .limit(300);
  const items = rows.map((r) => ({ ...r, votes: Number(r.votes) }));
  return {
    prevue: items.filter((r) => r.status === "prevue"),
    en_cours: items.filter((r) => r.status === "en_cours"),
    livree: items
      .filter((r) => r.status === "livree")
      .sort((a, b) => (b.deliveredAt?.getTime() ?? 0) - (a.deliveredAt?.getTime() ?? 0)),
  };
}

/* ──────────────── Micro-questions après usage ──────────────── */

const P = schema.feedbackPulses;

/** Faut-il poser la micro-question sur cette page ? Une fois par partie et par version, et au plus une fois toutes les PULSE_GAP_HOURS heures. */
export async function pulseDue(ctx: AccessContext, pagePath: string, now: Date = new Date(), dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "feedback.use")) return null;
  const moduleCode = pulseModuleFor(pagePath);
  if (!moduleCode) return null;
  const [r] = await dbx
    .select({
      same: sql<number>`count(*) filter (where ${P.module} = ${moduleCode} and ${P.appVersion} = ${CURRENT_RELEASE.version})::int`,
      recent: sql<number>`count(*) filter (where ${P.createdAt} >= ${new Date(now.getTime() - PULSE_GAP_HOURS * 36e5)})::int`,
    })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.userId, ctx.userId)));
  if (Number(r?.same ?? 0) > 0 || Number(r?.recent ?? 0) > 0) return null;
  return { module: moduleCode, label: moduleLabel(moduleCode) };
}

export const pulseSchema = z.object({
  pagePath: z.string().max(300),
  answer: z.enum(["oui", "non"], { message: "Répondez par oui ou par non" }),
  comment: optText(500),
});

/** Enregistre la réponse à la micro-question (une seule fois par partie et par version). */
export async function recordPulse(ctx: AccessContext, input: z.input<typeof pulseSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const d = pulseSchema.parse(input);
  const moduleCode = pulseModuleFor(d.pagePath);
  if (!moduleCode) throw new FeedbackError("Pas de question sur cette page.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        module: moduleCode,
        answer: d.answer,
        comment: d.comment,
        appVersion: CURRENT_RELEASE.version,
      })
      .onConflictDoNothing()
      .returning({ id: P.id });
    if (!row) throw new FeedbackError("Vous avez déjà répondu pour cette partie : merci !");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "feedback.pulse",
      entityType: "feedback_pulse",
      entityId: row.id,
      after: { module: moduleCode, answer: d.answer, comment: !!d.comment },
    });
    return { id: row.id, module: moduleCode };
  });
}

/** Résultats des micro-questions pour la direction : par partie, oui / non et derniers commentaires (anonymes), sur `days` jours. */
export async function pulseStats(ctx: AccessContext, days = 90, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.manage");
  const since = new Date(now.getTime() - days * 864e5);
  const where = and(eq(P.organizationId, ctx.organizationId), sql`${P.createdAt} >= ${since}`);
  const agg = await dbx
    .select({
      module: P.module,
      yes: sql<number>`count(*) filter (where ${P.answer} = 'oui')::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(P)
    .where(where)
    .groupBy(P.module);
  const comments = await dbx
    .select({
      module: P.module,
      answer: P.answer,
      comment: P.comment,
      appVersion: P.appVersion,
      createdAt: P.createdAt,
    })
    .from(P)
    .where(and(where, sql`${P.comment} IS NOT NULL`))
    .orderBy(desc(P.createdAt))
    .limit(100);
  return agg
    .map((a) => ({
      module: a.module,
      label: moduleLabel(a.module),
      yes: Number(a.yes),
      no: Number(a.total) - Number(a.yes),
      total: Number(a.total),
      comments: comments.filter((c) => c.module === a.module).slice(0, 5),
    }))
    .sort((a, b) => b.no - a.no || b.total - a.total);
}

/* ──────────────── Testeurs ALTAIR ──────────────── */

const T = schema.feedbackTesters;

export async function isTester(ctx: AccessContext, dbx: DB = defaultDb) {
  const [r] = await dbx
    .select({ u: T.userId })
    .from(T)
    .where(and(eq(T.organizationId, ctx.organizationId), eq(T.userId, ctx.userId)));
  return !!r;
}

/** Rejoindre ou quitter le programme Testeurs ALTAIR (chacun pour soi, à tout moment). */
export async function setTester(ctx: AccessContext, on: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  return dbx.transaction(async (tx) => {
    const changed = on
      ? (
          await tx
            .insert(T)
            .values({ organizationId: ctx.organizationId, userId: ctx.userId })
            .onConflictDoNothing()
            .returning({ u: T.userId })
        ).length > 0
      : (
          await tx
            .delete(T)
            .where(and(eq(T.organizationId, ctx.organizationId), eq(T.userId, ctx.userId)))
            .returning({ u: T.userId })
        ).length > 0;
    if (changed) {
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: on ? "feedback.tester_join" : "feedback.tester_leave",
        entityType: "feedback_tester",
        entityId: ctx.userId,
      });
      if (on) {
        const [me] = await tx
          .select({ name: schema.users.displayName })
          .from(schema.users)
          .where(eq(schema.users.id, ctx.userId));
        const managers = await managerIds(tx, ctx.organizationId);
        await notify(
          tx,
          ctx.organizationId,
          managers.filter((u) => u !== ctx.userId),
          {
            kind: "feedback_testeur",
            title: `${me?.name ?? "Un membre"} rejoint les Testeurs ALTAIR`,
            href: "/idees/gestion",
          },
        );
      }
    }
    return { on, changed };
  });
}

/** Liste des testeurs (direction) : nom, rôle, date d'arrivée et nombre de contributions. */
export async function listTesters(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.manage");
  const rows = await dbx
    .select({
      userId: T.userId,
      since: T.createdAt,
      name: schema.users.displayName,
      role: schema.memberships.role,
      ideas: sql<number>`(select count(*)::int from ${F} f where f.organization_id = ${T.organizationId} and f.author_id = ${T.userId})`,
      comments: sql<number>`(select count(*)::int from ${schema.feedbackComments} c where c.organization_id = ${T.organizationId} and c.user_id = ${T.userId} and c.kind in ('commentaire', 'reponse'))`,
    })
    .from(T)
    .innerJoin(schema.users, eq(schema.users.id, T.userId))
    .innerJoin(
      schema.memberships,
      and(eq(schema.memberships.userId, T.userId), eq(schema.memberships.organizationId, T.organizationId)),
    )
    .where(eq(T.organizationId, ctx.organizationId))
    .orderBy(asc(T.createdAt));
  return rows.map((r) => ({ ...r, ideas: Number(r.ideas), comments: Number(r.comments) }));
}

/** Tous les membres avec leurs contributions à la boîte à idées, points et niveau ; les plus actifs d'abord. */
export async function contributors(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const M = schema.memberships,
    U = schema.users,
    FI = schema.feedbackItems;
  const org = ctx.organizationId;
  const rows = await dbx
    .select({
      userId: M.userId,
      name: U.displayName,
      role: M.role,
      ideas: sql<number>`(select count(*)::int from ${FI} f where f.organization_id = ${org} and f.author_id = ${M.userId} and f.kind = 'idee')`,
      delivered: sql<number>`(select count(*)::int from ${FI} f where f.organization_id = ${org} and f.author_id = ${M.userId} and f.status = 'livree' and f.merged_into_id is null)`,
      votesReceived: sql<number>`(select count(*)::int from ${schema.feedbackVotes} v join ${FI} f on f.id = v.feedback_id where f.organization_id = ${org} and f.author_id = ${M.userId} and v.user_id <> ${M.userId})`,
      tester: sql<boolean>`exists (select 1 from ${schema.feedbackTesters} x where x.organization_id = ${org} and x.user_id = ${M.userId})`,
    })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .where(eq(M.organizationId, org));
  return rows
    .map((r) => {
      const c = { ideas: Number(r.ideas), delivered: Number(r.delivered), votesReceived: Number(r.votesReceived) };
      const points = contributionPoints(c);
      return {
        userId: r.userId,
        name: r.name,
        role: r.role,
        ...c,
        points,
        level: contributionLevel(points),
        tester: !!r.tester,
      };
    })
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "fr"));
}
