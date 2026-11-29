/**
 * Entraide (boîte à idées, lot 3, v0.41.0) : forum interne à l'organisation (questions, astuces, discussions),
 * solution retenue, sujet transformé en idée, modération par la direction et les ambassadeurs ; contributeurs et ambassadeurs.
 * Pas de page publique : ALTAIR n'a pas d'inscription publique.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { FORUM_CATEGORY_CODES, contributionLevel, contributionPoints, moduleOptions } from "@/lib/feedback/rules";
import { writeAudit } from "./audit";
import { FeedbackError, managerIds, notify, submitFeedback } from "./feedback";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const T = schema.forumTopics;
const R = schema.forumReplies;
const A = schema.feedbackAmbassadors;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const canManage = (ctx: AccessContext) => hasPermission(ctx.role, "feedback.manage");

export async function isAmbassador(ctx: AccessContext, dbx: DB | Tx = defaultDb) {
  const [r] = await dbx.select({ u: A.userId }).from(A).where(and(eq(A.organizationId, ctx.organizationId), eq(A.userId, ctx.userId)));
  return !!r;
}
/** Direction ou ambassadeur : épingler, verrouiller, masquer, marquer la solution. */
async function canModerate(ctx: AccessContext, dbx: DB | Tx) {
  return canManage(ctx) || isAmbassador(ctx, dbx);
}
async function ambassadorIds(dbx: DB | Tx, organizationId: string) {
  return (await dbx.select({ u: A.userId }).from(A).where(eq(A.organizationId, organizationId))).map((r) => r.u);
}

/* ──────────────── Sujets ──────────────── */

export const topicSchema = z.object({
  category: z.enum(FORUM_CATEGORY_CODES, { message: "Choisissez : question, astuce ou discussion" }),
  title: z.string().trim().min(5, "Le titre doit faire au moins 5 caractères").max(140, "Titre : 140 caractères au plus"),
  body: z.string().trim().min(10, "Expliquez en quelques mots (10 caractères au moins)").max(5000, "5 000 caractères au plus"),
  module: z.string().trim().max(40).optional().nullable().transform((v) => v || null)
    .refine((v) => v === null || moduleOptions().some((m) => m.slug === v), "Partie inconnue"),
});

/** Ouvre un sujet ; la direction et les ambassadeurs sont prévenus pour que personne ne reste sans réponse. */
export async function createTopic(ctx: AccessContext, input: z.input<typeof topicSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const d = topicSchema.parse(input);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"forum:" + ctx.organizationId}))`);
    const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${T.number}), 0)::int + 1` }).from(T).where(eq(T.organizationId, ctx.organizationId)) as [{ next: number }];
    const [row] = await tx.insert(T).values({ organizationId: ctx.organizationId, number: next, category: d.category, title: d.title, body: d.body, module: d.module, authorId: ctx.userId })
      .returning({ id: T.id, number: T.number });
    const [me] = await tx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, ctx.userId));
    const to = [...new Set([...(await managerIds(tx, ctx.organizationId)), ...(await ambassadorIds(tx, ctx.organizationId))])].filter((u) => u !== ctx.userId);
    await notify(tx, ctx.organizationId, to, { kind: "forum_sujet", title: `Entraide : ${d.title}`, body: `Nouveau sujet de ${me?.name ?? "un membre"}.`, href: `/idees/entraide/${row!.id}` });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.topic", entityType: "forum_topic", entityId: row!.id, after: d });
    return row!;
  });
}

export const topicListSchema = z.object({
  category: z.enum(FORUM_CATEGORY_CODES).optional().catch(undefined),
  filter: z.enum(["tous", "sans_reponse", "resolus", "miens"]).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
});

const replyCount = sql<number>`(select count(*)::int from ${R} r where r.topic_id = ${T.id} and not r.hidden)`;

/** Liste des sujets : épinglés d'abord, puis par dernière activité. Les sujets masqués ne sont vus que par la direction. */
export async function listTopics(ctx: AccessContext, input: z.input<typeof topicListSchema> = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const f = topicListSchema.parse(input);
  const conds = [eq(T.organizationId, ctx.organizationId)];
  if (!canManage(ctx)) conds.push(eq(T.hidden, false));
  if (f.category) conds.push(eq(T.category, f.category));
  if (f.filter === "sans_reponse") conds.push(sql`${replyCount} = 0`);
  if (f.filter === "resolus") conds.push(sql`${T.solutionReplyId} IS NOT NULL`);
  if (f.filter === "miens") conds.push(sql`(${T.authorId} = ${ctx.userId} OR exists (select 1 from ${R} r where r.topic_id = ${T.id} and r.author_id = ${ctx.userId}))`);
  if (f.q) {
    const like = "%" + f.q.replace(/[%_\\]/g, "\\$&") + "%";
    conds.push(sql`(${T.title} ILIKE ${like} OR ${T.body} ILIKE ${like} OR ${T.number}::text = ${f.q.replace(/^n°?\s*/i, "")})`);
  }
  const rows = await dbx.select({
    id: T.id, number: T.number, category: T.category, title: T.title, module: T.module, pinned: T.pinned, locked: T.locked, hidden: T.hidden,
    solved: sql<boolean>`${T.solutionReplyId} IS NOT NULL`, ideaId: T.ideaId, lastActivityAt: T.lastActivityAt, createdAt: T.createdAt,
    authorName: schema.users.displayName, replies: replyCount,
  }).from(T).innerJoin(schema.users, eq(schema.users.id, T.authorId)).where(and(...conds))
    .orderBy(desc(T.pinned), desc(T.lastActivityAt)).limit(200);
  return rows.map((r) => ({ ...r, replies: Number(r.replies) }));
}

async function loadTopic(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new FeedbackError("Sujet introuvable.");
  const [t] = await dbx.select().from(T).where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!t || (t.hidden && !canManage(ctx) && t.authorId !== ctx.userId)) throw new FeedbackError("Sujet introuvable.");
  return t;
}

/** Fiche d'un sujet : message, réponses (les masquées seulement pour la modération), droits de la personne. */
export async function getTopic(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const t = await loadTopic(ctx, id, dbx);
  const moderator = await canModerate(ctx, dbx);
  const ambassadors = new Set(await ambassadorIds(dbx, ctx.organizationId));
  const [author, replies, idea] = await Promise.all([
    dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, t.authorId)).then((r) => r[0]?.name ?? "—"),
    dbx.select({ id: R.id, body: R.body, hidden: R.hidden, createdAt: R.createdAt, authorId: R.authorId, authorName: schema.users.displayName })
      .from(R).innerJoin(schema.users, eq(schema.users.id, R.authorId)).where(and(eq(R.topicId, id), moderator ? sql`true` : eq(R.hidden, false))).orderBy(asc(R.createdAt)),
    t.ideaId ? dbx.select({ id: schema.feedbackItems.id, number: schema.feedbackItems.number, title: schema.feedbackItems.title, status: schema.feedbackItems.status })
      .from(schema.feedbackItems).where(eq(schema.feedbackItems.id, t.ideaId)).then((r) => r[0] ?? null) : Promise.resolve(null),
  ]);
  const isAuthor = t.authorId === ctx.userId;
  return {
    topic: t, authorName: author, authorAmbassador: ambassadors.has(t.authorId), idea,
    replies: replies.map((r) => ({ ...r, ambassador: ambassadors.has(r.authorId), solution: r.id === t.solutionReplyId })),
    can: { moderate: moderator, manage: canManage(ctx), isAuthor, reply: !t.locked || moderator, solve: t.category === "question" && (isAuthor || moderator), toIdea: !t.ideaId && (isAuthor || moderator) },
  };
}

export const replySchema = z.object({ body: z.string().trim().min(2, "Réponse trop courte").max(4000, "4 000 caractères au plus") });

/** Répond ; l'auteur du sujet et les personnes qui y ont déjà répondu sont prévenus. */
export async function addReply(ctx: AccessContext, topicId: string, input: z.input<typeof replySchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const d = replySchema.parse(input);
  const t = await loadTopic(ctx, topicId, dbx);
  if (t.locked && !(await canModerate(ctx, dbx))) throw new FeedbackError("Ce sujet est fermé aux nouvelles réponses.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(R).values({ organizationId: ctx.organizationId, topicId, authorId: ctx.userId, body: d.body }).returning({ id: R.id });
    await tx.update(T).set({ lastActivityAt: new Date() }).where(eq(T.id, topicId));
    const others = await tx.select({ u: R.authorId }).from(R).where(eq(R.topicId, topicId));
    const [me] = await tx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, ctx.userId));
    const to = [...new Set([t.authorId, ...others.map((o) => o.u)])].filter((u) => u !== ctx.userId);
    await notify(tx, ctx.organizationId, to, { kind: "forum_reponse", title: `Réponse de ${me?.name ?? "un membre"} : ${t.title}`, body: d.body.slice(0, 200), href: `/idees/entraide/${topicId}` });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.reply", entityType: "forum_topic", entityId: topicId, after: { replyId: row!.id } });
    return row!;
  });
}

/** Marque (ou retire) la réponse qui a résolu une question : l'auteur du sujet ou la modération. */
export async function markSolution(ctx: AccessContext, topicId: string, replyId: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const t = await loadTopic(ctx, topicId, dbx);
  if (t.category !== "question") throw new FeedbackError("Seule une question a une solution.");
  if (t.authorId !== ctx.userId && !(await canModerate(ctx, dbx))) throw new FeedbackError("Seul l'auteur de la question ou un ambassadeur peut choisir la solution.");
  let reply: { id: string; authorId: string } | undefined;
  if (replyId) {
    if (!isUuid(replyId)) throw new FeedbackError("Réponse introuvable.");
    [reply] = await dbx.select({ id: R.id, authorId: R.authorId }).from(R).where(and(eq(R.id, replyId), eq(R.topicId, topicId), eq(R.hidden, false)));
    if (!reply) throw new FeedbackError("Réponse introuvable.");
  }
  return dbx.transaction(async (tx) => {
    await tx.update(T).set({ solutionReplyId: reply?.id ?? null }).where(eq(T.id, topicId));
    if (reply && reply.authorId !== ctx.userId) {
      await notify(tx, ctx.organizationId, [reply.authorId], { kind: "forum_solution", title: `Votre réponse a résolu « ${t.title} »`, body: "Merci pour votre aide : elle compte dans vos points de contribution.", href: `/idees/entraide/${topicId}` });
    }
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.solution", entityType: "forum_topic", entityId: topicId, before: { solution: t.solutionReplyId }, after: { solution: reply?.id ?? null } });
  });
}

export const moderateSchema = z.object({ pinned: z.boolean().optional(), locked: z.boolean().optional(), hidden: z.boolean().optional() });

/** Épingler, fermer ou masquer un sujet (direction et ambassadeurs). */
export async function moderateTopic(ctx: AccessContext, topicId: string, input: z.input<typeof moderateSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  if (!(await canModerate(ctx, dbx))) throw new FeedbackError("Réservé à la direction et aux ambassadeurs.");
  const d = moderateSchema.parse(input);
  const t = await loadTopic(ctx, topicId, dbx);
  return dbx.transaction(async (tx) => {
    await tx.update(T).set(d).where(eq(T.id, topicId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.moderate", entityType: "forum_topic", entityId: topicId, before: { pinned: t.pinned, locked: t.locked, hidden: t.hidden }, after: d });
  });
}

/** Masque ou rétablit une réponse (direction et ambassadeurs) ; une réponse masquée ne peut plus être la solution. */
export async function hideReply(ctx: AccessContext, replyId: string, hidden: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  if (!(await canModerate(ctx, dbx))) throw new FeedbackError("Réservé à la direction et aux ambassadeurs.");
  if (!isUuid(replyId)) throw new FeedbackError("Réponse introuvable.");
  const [r] = await dbx.select().from(R).where(and(eq(R.id, replyId), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new FeedbackError("Réponse introuvable.");
  return dbx.transaction(async (tx) => {
    await tx.update(R).set({ hidden }).where(eq(R.id, replyId));
    if (hidden) await tx.update(T).set({ solutionReplyId: null }).where(and(eq(T.id, r.topicId), eq(T.solutionReplyId, replyId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.hide_reply", entityType: "forum_reply", entityId: replyId, before: { hidden: r.hidden }, after: { hidden } });
    return { topicId: r.topicId };
  });
}

/** Transforme un sujet en idée de la boîte à idées (avec lien retour) : l'auteur du sujet ou la modération. */
export async function topicToIdea(ctx: AccessContext, topicId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const t0 = await loadTopic(ctx, topicId, dbx);
  if (t0.ideaId) throw new FeedbackError("Ce sujet a déjà été transformé en idée.");
  if (t0.authorId !== ctx.userId && !(await canModerate(ctx, dbx))) throw new FeedbackError("Seul l'auteur du sujet ou un ambassadeur peut en faire une idée.");
  // Tout dans une transaction, sujet verrouillé : un double clic ne crée pas deux idées, et une erreur n'en laisse pas d'orpheline.
  return dbx.transaction(async (tx) => {
    const [t] = await tx.select().from(T).where(and(eq(T.id, topicId), eq(T.organizationId, ctx.organizationId))).for("update");
    if (!t) throw new FeedbackError("Sujet introuvable.");
    if (t.ideaId) throw new FeedbackError("Ce sujet a déjà été transformé en idée.");
    const idea = await submitFeedback(ctx, { kind: "idee", title: t.title, body: `${t.body}\n\n(Issu du sujet d'entraide n°${t.number}.)`.slice(0, 4000), module: t.module, pagePath: `/idees/entraide/${t.id}` }, null, {}, tx as unknown as DB);
    await tx.update(T).set({ ideaId: idea.id, lastActivityAt: new Date() }).where(eq(T.id, topicId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "forum.to_idea", entityType: "forum_topic", entityId: topicId, after: { ideaId: idea.id } });
    return idea;
  });
}

/* ──────────────── Contributeurs et ambassadeurs ──────────────── */

/** Tous les membres avec leurs contributions, points et niveau ; les plus actifs d'abord. */
export async function contributors(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const M = schema.memberships, U = schema.users, FI = schema.feedbackItems;
  const org = ctx.organizationId;
  const rows = await dbx.select({
    userId: M.userId, name: U.displayName, role: M.role,
    ideas: sql<number>`(select count(*)::int from ${FI} f where f.organization_id = ${org} and f.author_id = ${M.userId} and f.kind = 'idee')`,
    delivered: sql<number>`(select count(*)::int from ${FI} f where f.organization_id = ${org} and f.author_id = ${M.userId} and f.status = 'livree' and f.merged_into_id is null)`,
    votesReceived: sql<number>`(select count(*)::int from ${schema.feedbackVotes} v join ${FI} f on f.id = v.feedback_id where f.organization_id = ${org} and f.author_id = ${M.userId} and v.user_id <> ${M.userId})`,
    replies: sql<number>`(select count(*)::int from ${R} r where r.organization_id = ${org} and r.author_id = ${M.userId} and not r.hidden)`,
    solutions: sql<number>`(select count(*)::int from ${T} t join ${R} r on r.id = t.solution_reply_id where t.organization_id = ${org} and r.author_id = ${M.userId} and t.author_id <> ${M.userId})`,
    topics: sql<number>`(select count(*)::int from ${T} t where t.organization_id = ${org} and t.author_id = ${M.userId} and not t.hidden)`,
    tester: sql<boolean>`exists (select 1 from ${schema.feedbackTesters} x where x.organization_id = ${org} and x.user_id = ${M.userId})`,
    ambassador: sql<boolean>`exists (select 1 from ${A} a where a.organization_id = ${org} and a.user_id = ${M.userId})`,
  }).from(M).innerJoin(U, eq(U.id, M.userId)).where(eq(M.organizationId, org));
  return rows.map((r) => {
    const c = { ideas: Number(r.ideas), delivered: Number(r.delivered), votesReceived: Number(r.votesReceived), replies: Number(r.replies), solutions: Number(r.solutions), topics: Number(r.topics) };
    const points = contributionPoints(c);
    return { userId: r.userId, name: r.name, role: r.role, ...c, points, level: contributionLevel(points), tester: !!r.tester, ambassador: !!r.ambassador };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "fr"));
}

/** Nomme ou retire un ambassadeur (direction) ; la personne est prévenue. */
export async function setAmbassador(ctx: AccessContext, userId: string, on: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.manage");
  if (!isUuid(userId)) throw new FeedbackError("Membre introuvable.");
  const [m] = await dbx.select({ u: schema.memberships.userId }).from(schema.memberships).where(and(eq(schema.memberships.organizationId, ctx.organizationId), eq(schema.memberships.userId, userId)));
  if (!m) throw new FeedbackError("Membre introuvable.");
  return dbx.transaction(async (tx) => {
    const changed = on
      ? (await tx.insert(A).values({ organizationId: ctx.organizationId, userId, appointedBy: ctx.userId }).onConflictDoNothing().returning({ u: A.userId })).length > 0
      : (await tx.delete(A).where(and(eq(A.organizationId, ctx.organizationId), eq(A.userId, userId))).returning({ u: A.userId })).length > 0;
    if (changed) {
      if (on && userId !== ctx.userId) {
        await notify(tx, ctx.organizationId, [userId], { kind: "forum_ambassadeur", title: "Vous êtes nommé ambassadeur ALTAIR", body: "Vous pouvez épingler les sujets utiles, marquer les solutions et aider les nouveaux. Merci !", href: "/idees/entraide" });
      }
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "forum.ambassador_add" : "forum.ambassador_remove", entityType: "user", entityId: userId });
    }
    return { changed };
  });
}

/** Résumé pour l'en-tête de l'entraide : sujets sans réponse (pour la modération). */
export async function unansweredCount(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "feedback.use");
  const [r] = await dbx.select({ n: sql<number>`count(*)::int` }).from(T).where(and(eq(T.organizationId, ctx.organizationId), eq(T.hidden, false), sql`${replyCount} = 0`));
  return Number(r?.n ?? 0);
}

