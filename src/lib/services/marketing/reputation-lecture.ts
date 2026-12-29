import { trouveMots } from "@/lib/format/sans-accent";
import { REWRITTEN_DAYS, REWRITTEN_MARGIN_MIN } from "@/lib/reputation/avis-change";
import { type SQL, sql, and, eq, or, isNull, isNotNull, gte, lte, notInArray, inArray, desc } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  reviewStats,
  themeStats,
  isTheme,
  themesOf,
  themeTrend,
  levelOf,
  type Level,
  buildReplyDraft,
  signatureFor,
  isReplyAction,
} from "@/lib/reputation/rules";
import { REVIEW_GONE, splitTranslation } from "@/lib/google/moderation";
import { todayParis } from "@/lib/web/scope";
import { apologyInstead } from "@/lib/reputation/avis-grave";
import { draftLanguage } from "@/lib/reputation/reply-safety";
import { replyKeywords } from "@/lib/services/marketing/reply-keywords";
import { reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { V, orgIsDemo, load } from "@/lib/services/marketing/reputation-commun";
import { getSettings } from "@/lib/services/marketing/reputation-reglages";
import { assigneesGone } from "@/lib/services/marketing/reputation-attribution";

export const REVIEW_FILTERS = ["a_repondre", "a_relire", "negatifs", "tous", "transmis"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

/**
 * Avis Google qui attendent une personne : réponse ou correction retenue (1-2 ★, sensible, autre langue, mot interdit) ;
 * réponse que Google n'a pas prise et qui ne repartira plus seule (30 jours, hors avis supprimé) ; avis 1-2 ★ des 30
 * derniers jours sans réponse prévue ; réponse disparue de Google depuis moins de 7 jours ; avis tombé à 1-2 ★ après la réponse (même règle que `avisChange`). À joindre à un filtre d'organisation et d'établissement.
 */
export function needsPerson(today: string, now: Date) {
  const P = schema.reviewPublications;
  const monthAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const publication = (where?: SQL) =>
    sql`EXISTS (SELECT 1 FROM ${P} WHERE ${and(eq(P.reviewId, V.id), eq(P.organizationId, V.organizationId), where)})`;
  return and(
    eq(V.source, "google"),
    or(
      // Correction retenue d'une réponse déjà en ligne : elle attend aussi une personne.
      publication(and(eq(P.status, "blocked"), or(isNull(V.replyText), isNotNull(P.replaces)))),
      publication(
        and(
          isNull(V.replyText),
          eq(P.status, "failed"),
          isNull(P.nextAttemptAt),
          gte(P.updatedAt, new Date(now.getTime() - 30 * 86_400_000)),
          sql`${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`,
        ),
      ),
      and(
        isNull(V.replyText),
        lte(V.rating, 2),
        gte(V.reviewedOn, monthAgo),
        sql`NOT ${publication(or(notInArray(P.status, ["cancelled", "skipped"]), eq(P.lastError, REVIEW_GONE)))}`,
      ),
      // Réponse d'ALTAIR disparue de Google : l'avis y est sans réponse alors qu'il compte ici comme répondu (C04-386).
      // Une semaine, comme une publication Instagram ou Facebook disparue : elle a pu être retirée exprès.
      and(
        isNotNull(V.replyText),
        publication(
          and(
            eq(P.status, "published"),
            eq(P.googleReplyState, "DELETED"),
            gte(P.updatedAt, new Date(now.getTime() - 7 * 86_400_000)),
            sql`${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`,
          ),
        ),
      ),
      and(
        isNotNull(V.replyText),
        lte(V.rating, 2),
        gte(V.externalUpdatedAt, new Date(now.getTime() - REWRITTEN_DAYS * 86_400_000)),
        sql`${V.externalUpdatedAt} > ${V.repliedAt} + make_interval(mins => ${REWRITTEN_MARGIN_MIN})`,
        // Correction déjà prévue : elle part toute seule.
        sql`NOT ${publication(inArray(P.status, ["scheduled", "publishing"]))}`,
      ),
    ),
  );
}

/** « Voir tout » : au plus ce nombre d'avis sur une page. */
export const REVIEWS_SHOW_ALL_MAX = 1000;

/** Avis visibles pour une sélection : organisation et établissements ouverts à la personne ; null sans établissement. */
async function reviewScope(ctx: AccessContext, selection: string, dbx: DB) {
  assertPermission(ctx, "reviews.view");
  const ests = await resolveEstablishmentScope(ctx, selection, dbx);
  return ests.length ? and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, ests)) : null;
}

/**
 * Avis de l'accueil « À faire », sans relire les textes (C10-056) : sans réponse et qu'une personne doit traiter, dont 1 ou 2
 * étoiles ; `alone`, réponses qui partiront seules (C04-391) ; `again`, avis déjà répondus qui en attendent une autre (C04-390).
 */
export async function unansweredReviews(
  ctx: AccessContext,
  selection: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  const scope = await reviewScope(ctx, selection, dbx);
  if (!scope) return { count: 0, low: 0, alone: 0, again: 0 };
  const P = schema.reviewPublications;
  // Prévue ou réessayée d'ici peu. En retard de plus d'un jour, elle ne part plus : la personne doit la voir.
  const leaves = sql`coalesce(${or(
    eq(P.status, "publishing"),
    and(
      or(eq(P.status, "scheduled"), and(eq(P.status, "failed"), isNotNull(P.nextAttemptAt))),
      sql`coalesce(${P.nextAttemptAt}, ${P.scheduledFor}) > ${new Date(now.getTime() - 86_400_000)}`,
    ),
  )}, false)`;
  // Avis supprimé chez Google : plus personne ne peut y répondre.
  const open = sql`${V.repliedAt} IS NULL AND ${P.lastError} IS DISTINCT FROM ${REVIEW_GONE}`;
  const [r] = await dbx
    .select({
      count: sql<number>`(count(*) filter (where ${open} AND NOT ${leaves}))::int`,
      low: sql<number>`(count(*) filter (where ${open} AND NOT ${leaves} AND ${V.rating} <= 2))::int`,
      alone: sql<number>`(count(*) filter (where ${open} AND ${leaves}))::int`,
      again: sql<number>`(count(*) filter (where ${V.repliedAt} IS NOT NULL AND ${needsPerson(todayParis(now), now)}))::int`,
    })
    .from(V)
    .leftJoin(P, and(eq(P.reviewId, V.id), eq(P.organizationId, V.organizationId)))
    .where(scope);
  return r!;
}

/** Note moyenne, nombre et retards : les chiffres de la page Avis, sans la liste ni les textes (C10-056). */
export async function reviewFigures(ctx: AccessContext, selection: string, today: string, dbx: DB = defaultDb) {
  const scope = await reviewScope(ctx, selection, dbx);
  return reviewStats(scope ? await reviewDates(scope, dbx) : [], today);
}
/** Avis supprimé chez Google : la relecture avant l'envoi l'a vu, plus personne ne peut y répondre (C04-392). */
export const deletedOnGoogle = sql`EXISTS (SELECT 1 FROM ${schema.reviewPublications} WHERE ${and(
  eq(schema.reviewPublications.reviewId, V.id),
  eq(schema.reviewPublications.organizationId, V.organizationId),
  eq(schema.reviewPublications.lastError, REVIEW_GONE),
)})`;
const reviewDates = (scope: SQL | undefined, dbx: DB) =>
  dbx
    .select({
      rating: V.rating,
      reviewedOn: V.reviewedOn,
      repliedAt: V.repliedAt,
      source: V.source,
      gone: sql<boolean>`coalesce(${schema.reviewPublications.lastError} = ${REVIEW_GONE}, false)`,
    })
    .from(V)
    .leftJoin(
      schema.reviewPublications,
      and(eq(schema.reviewPublications.reviewId, V.id), eq(schema.reviewPublications.organizationId, V.organizationId)),
    )
    .where(scope);

/**
 * Avis du périmètre. Audit Marketing MK-10 (v0.583) : les chiffres sont calculés sur des colonnes légères (note, dates,
 * plateforme) et la page d'avis est tirée par la base (filtre, tri, limite, décalage) ; le texte n'est lu que pour la page
 * affichée et pour les thèmes des 12 derniers mois. Plus de plafond silencieux à 300 avis.
 */
export async function listReviews(
  ctx: AccessContext,
  opts: {
    selection: string | "all";
    filter?: ReviewFilter;
    source?: string;
    /** Un seul site pour tout, chiffres compris (« ma note Google ») ; `source` ne trie que la liste. */
    only?: string;
    theme?: string;
    /** Mots cherchés dans le nom du client, son avis et la réponse, accents et majuscules ignorés. */
    q?: string;
    /** Page (1…) de `perPage` avis ; sans `perPage`, les 300 plus récents (accueil, tableau de bord). */
    page?: number;
    perPage?: number;
    /** « Voir tout » : jusqu'à REVIEWS_SHOW_ALL_MAX avis. */
    all?: boolean;
    /** false : la liste seule, sans relire tous les avis pour des chiffres que l'écran n'affiche pas (appli MARKETING). */
    statistics?: boolean;
  },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.view");
  const ests = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  const isDemo = await orgIsDemo(ctx.organizationId, dbx);
  if (!ests.length)
    return { rows: [], total: 0, stats: reviewStats([], today), themes: themeStats([]), themeTrend: [], isDemo };
  const scope = and(
    eq(V.organizationId, ctx.organizationId),
    inArray(V.establishmentId, ests),
    opts.only ? eq(V.source, opts.only) : undefined,
  );
  const yearAgo = new Date(Date.parse(`${today}T12:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const [light, yearTexts] =
    opts.statistics === false
      ? [[], []]
      : await Promise.all([
          reviewDates(scope, dbx),
          dbx
            .select({ rating: V.rating, text: V.text, reviewedOn: V.reviewedOn })
            .from(V)
            .where(and(scope, sql`${V.reviewedOn} > ${yearAgo}`)),
        ]);
  const stats = reviewStats(light, today);
  const f = opts.filter ?? "tous";
  const theme = opts.theme && isTheme(opts.theme) ? opts.theme : null;
  const q = opts.q?.trim();
  const where = and(
    scope,
    f === "a_repondre"
      ? and(isNull(V.repliedAt), sql`NOT ${deletedOnGoogle}`)
      : f === "negatifs"
        ? lte(V.rating, 2)
        : f === "transmis"
          ? and(eq(V.assignedTo, ctx.userId), isNull(V.repliedAt), sql`NOT ${deletedOnGoogle}`)
          : f === "a_relire"
            ? needsPerson(today, new Date())
            : undefined,
    opts.source ? eq(V.source, opts.source) : undefined,
    // Même période que le nombre affiché à côté du thème (« 12 avis » puis 40 dans la liste).
    theme ? sql`${V.reviewedOn} > ${yearAgo}` : undefined,
  );
  const perPage = opts.all ? REVIEWS_SHOW_ALL_MAX : (opts.perPage ?? 300);
  // Dernière page vidée par les réponses qu'on vient d'envoyer : la nouvelle dernière page, jamais « Rien à traiter ».
  const offsetFor = (n: number) =>
    opts.all
      ? 0
      : (Math.min(Math.max(1, Math.floor(opts.page ?? 1)), Math.max(1, Math.ceil(n / perPage))) - 1) * perPage;
  const base = () =>
    dbx
      .select({ r: V, est: schema.establishments.name })
      .from(V)
      .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
      .where(where)
      .orderBy(desc(V.reviewedOn), desc(V.createdAt), desc(V.id));
  const enrich = (xs: { r: typeof V.$inferSelect; est: string }[]) =>
    xs.map(({ r, est }) => ({ ...r, establishmentName: est, themes: themesOf(r.text) }));
  let rows: ReturnType<typeof enrich>;
  let total: number;
  if (theme || q) {
    // Les thèmes viennent du texte (mots-clés) : filtrés ici, comme la recherche, sur les avis du filtre choisi.
    // La recherche d'abord : relire les thèmes de tous les avis coûtait plus d'une seconde sur 40 000 avis.
    const found = (await base()).filter(
      ({ r }) => !q || trouveMots(`${r.author ?? ""}\n${r.text ?? ""}\n${r.replyText ?? ""}`, q),
    );
    const matching = theme ? found.filter(({ r }) => themesOf(r.text).includes(theme)) : found;
    total = matching.length;
    rows = enrich(matching.slice(offsetFor(total), offsetFor(total) + perPage));
  } else {
    const [count] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(V)
      .where(where);
    total = count?.n ?? 0;
    rows = enrich(await base().limit(perPage).offset(offsetFor(total)));
  }
  return { rows, total, stats, themes: themeStats(yearTexts), themeTrend: themeTrend(yearTexts, today), isDemo };
}

export async function getReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const r = await load(ctx, id, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const settings = await getSettings(ctx, r.establishmentId, dbx);
  const name = est?.name ?? "notre établissement";
  const policy = (await reputationPolicyFor(ctx, [r.establishmentId], dbx)).get(r.establishmentId)!;
  const level = policy.levels[Number(levelOf(r.rating)) as Level];
  // Même langue que la publication automatique : un avis en espagnol reçoit une proposition en espagnol.
  const { language, template } = draftLanguage(splitTranslation(r.text).original, level.template, policy.language);
  const built = buildReplyDraft(
    r,
    apologyInstead(r, {
      establishment: name,
      signature: signatureFor(settings.signature, name, language),
      action: level.action,
      template,
      keywords: await replyKeywords(ctx.organizationId, r.establishmentId, level.keywords, policy.forbiddenWords, dbx),
      tone: policy.tone,
      language,
      forbiddenWords: policy.forbiddenWords,
    }),
  );
  const [assignee] = r.assignedTo
    ? await dbx
        .select({ id: schema.users.id, name: schema.users.displayName })
        .from(schema.users)
        .where(eq(schema.users.id, r.assignedTo))
    : [];
  // Par qui et quand (C04-282) : gardés depuis toujours, affichés nulle part. Sans personne, c'est la règle automatique.
  const [by] =
    assignee && r.assignedBy && r.assignedBy !== assignee.id
      ? await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, r.assignedBy))
      : [];
  const gone = !!assignee && !r.repliedAt && (await assigneesGone(ctx, [r], dbx)).has(r.id);
  return {
    review: r,
    establishmentName: name,
    draft: built.text,
    draftBlocked: built.blocked,
    draftMethod: built.method,
    /** Règle enregistrée avec l'avis (sinon celle d'aujourd'hui) et action qui a servi au brouillon. */
    ruleAction: isReplyAction(r.ruleAction) ? r.ruleAction : null,
    action: level.action,
    tone: policy.tone,
    language,
    forbiddenWords: policy.forbiddenWords,
    /** `gone` : parti de l'équipe ou sans droit sur les avis de ce restaurant depuis la transmission. */
    assignee: assignee ? { ...assignee, gone, by: by?.name ?? null, at: r.assignedAt } : null,
    /** Assistant IA non branché sur les réponses (clé absente, K-152) : brouillons par modèle seulement. */
    aiActive: false as const,
  };
}
