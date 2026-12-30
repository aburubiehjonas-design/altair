/**
 * Réseaux sociaux, lot 4 du Marketing complet (v0.699, demande de Jonas du 20/12/2026) :
 * - Commentaires : ceux des publications faites par ALTAIR ces 30 derniers jours, lus en direct chez Meta (rien n'est
 *   enregistré), et réponse publique écrite par une personne (jamais automatique), auditée.
 * - Recopier une publication vers d'autres établissements : copie « à valider » par chaque établissement, texte adapté
 *   (nom, quartier), photos partagées seulement.
 * - Comparer son compte Instagram à 5 comptes professionnels publics (Business Discovery, lecture seule).
 */
import { facebookTexte } from "@/lib/social/en-ligne";
import { ordreNom } from "@/lib/db/contient";
import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { deLieu } from "@/lib/format/lieu";
import { randomBytes } from "node:crypto";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { logged } from "@/lib/fallback";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { writeAudit } from "@/lib/services/core/audit";
import { SocialError } from "@/lib/services/marketing/social-commun";
import {
  engagementConnection,
  surAutrePage,
  waitingCache,
  waitingKey,
} from "@/lib/services/marketing/social-connexion";
import { tellPostToApprove } from "@/lib/services/marketing/social-envoi";
import { announcesClosure } from "@/lib/social/deja-dit";
import { closedDays } from "@/lib/services/marketing/post-facts";
import {
  COMMENT_MAX_CHARS,
  MetaError,
  discoverAccount,
  instagramProfile,
  listComments,
  readComments,
  replyToComment,
  type MetaFetcher,
  type SocialComment,
} from "@/lib/social/meta";
import {
  addDaysIso,
  captionProblems,
  isNetwork,
  parisDay,
  parisInstant,
  parisTime,
  type SocialNetwork,
} from "@/lib/social/rules";
import { placeName } from "@/lib/google-posts/rules";
import {
  COMPETITORS_MAX,
  accountStats,
  adaptCaption,
  compareAccounts,
  parseUsernames,
  type AccountStats,
} from "@/lib/social/engagement";

const P = schema.socialPosts,
  S = schema.socialSettings,
  M = schema.mediaAssets,
  E = schema.establishments;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const PUBLISHED = ["publie", "partiel"];
/** Publications examinées pour les commentaires : 30 derniers jours, 10 au plus (une lecture Meta par réseau). */
export const COMMENT_POSTS_DAYS = 30;
export const COMMENT_POSTS_MAX = 10;
/** Lectures simultanées chez Meta. */
const READS_AT_ONCE = 5;

const metaMessage = (e: unknown) => (e instanceof MetaError ? new SocialError(e.message) : e);
const missingPermission = (e: unknown) => e instanceof MetaError && /Permission Meta manquante/.test(e.message);
const RELINK =
  "Meta n'a pas encore autorisé la lecture et la réponse aux commentaires : reliez de nouveau la page dans Réglages › Connexions et acceptez « commentaires ».";

/** `setAside` : une personne a noté qu'il n'appelle pas de réponse (« 😍 », un ami cité). */
export type ReadComment = SocialComment & { setAside: boolean };

export type PostComments = {
  postId: string;
  network: SocialNetwork;
  caption: string;
  publishedAt: Date | null;
  permalink: string | null;
  comments: ReadComment[];
  /** Commentaires plus anciens non lus : trop nombreux sous cette publication. */
  more: boolean;
};

/** Commentaires des publications récentes d'un réseau (ou des deux), les plus récents d'abord. null = rien de relié. */
export async function listRecentComments(
  ctx: AccessContext,
  establishmentId: string,
  network: SocialNetwork | null,
  now = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const c = await engagementConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!c) return null;
  const since = new Date(now.getTime() - COMMENT_POSTS_DAYS * 86_400_000);
  const found = await dbx
    .select({ id: P.id, caption: P.caption, kind: P.kind, external: P.external, publishedAt: P.publishedAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        inArray(P.status, PUBLISHED),
        gte(P.publishedAt, since),
        ne(P.kind, "story"),
      ),
    )
    .orderBy(desc(P.publishedAt))
    .limit(200);
  const autre = await surAutrePage(ctx.organizationId, e.id, c.conn.pageId, dbx);
  const enLigneSur = (p: (typeof found)[number]) =>
    (["instagram", "facebook"] as const).flatMap((n) => {
      const ext = p.external[n];
      return (network && network !== n) || !ext?.id || ext.parAltair || (n === "instagram" && !c.conn.igUserId)
        ? []
        : [{ p, n, ext }];
    });
  // Page changée depuis la parution (tour 184) : ces commentaires se lisent là-bas, l'écran le dit.
  const surLaPage = (r: ReturnType<typeof enLigneSur>[number]) => !autre(r.n, r.ext.id, r.p.publishedAt);
  const ancienne = found.filter((p) => enLigneSur(p).some((r) => !surLaPage(r))).length;
  // Les publications de l'autre réseau ne prennent pas la place de celles qu'on lit ici.
  const readable = found.filter((p) => enLigneSur(p).some(surLaPage));
  const posts = readable.slice(0, COMMENT_POSTS_MAX);
  // Publications plus anciennes de la période, non lues : l'écran le dit au lieu d'annoncer « tout est répondu ».
  const notRead = readable.length - posts.length;
  const out: PostComments[] = [];
  let error: string | null = null,
    gone = 0;
  const toAnswer = () => out.reduce((a, p) => a + p.comments.filter((x) => !x.answered && !x.setAside).length, 0);
  const reads = posts.flatMap((p) => enLigneSur(p).filter(surLaPage));
  // Quelques lectures à la fois (tour 38) : l'une après l'autre, dix publications faisaient attendre la page plusieurs secondes.
  const aside = await commentsSetAside(
    ctx.organizationId,
    posts.map((p) => p.id),
    dbx,
  );
  for (let i = 0; i < reads.length; i += READS_AT_ONCE) {
    const batch = reads.slice(i, i + READS_AT_ONCE);
    const results = await Promise.allSettled(
      batch.map(({ n, ext }) => readComments(c.conn, n, ext.id, c.igUsername, fetcher)),
    );
    for (const [k, r] of results.entries()) {
      const { p, n, ext } = batch[k]!;
      if (r.status === "fulfilled") {
        out.push({
          postId: p.id,
          network: n,
          // Texte corrigé après la parution : celui que les clients commentent.
          caption: n === "facebook" ? facebookTexte(p) : p.caption,
          publishedAt: p.publishedAt,
          permalink: ext.permalink ?? null,
          more: r.value.more,
          comments: r.value.comments.map((x) => ({ ...x, setAside: isSetAside(aside, p.id, x) })),
        });
        continue;
      }
      const err: unknown = r.reason;
      if (!(err instanceof MetaError)) throw err;
      // Publication retirée directement sur le réseau : rien à relier ni à corriger, l'écran le dit simplement.
      if (err.gone) {
        gone++;
        continue;
      }
      error = missingPermission(err) ? RELINK : err.message;
      if (missingPermission(err)) return { posts: out, error, toAnswer: toAnswer(), notRead, gone, ancienne };
    }
  }
  if (network && !fetcher) waitingCache.set(waitingKey(e.id, network), error ? null : toAnswer());
  return {
    posts: out,
    error,
    toAnswer: toAnswer(),
    notRead,
    gone,
    ancienne,
  };
}

/**
 * Commentaires sans réponse par réseau, pour l'écran Aujourd'hui (tour 125) : même lecture et même nombre que la page
 * Commentaires. Lecture ratée : `null`, jamais « aucun ».
 */
export async function commentsWaiting(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<{ network: SocialNetwork; n: number | null }[]> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const out: { network: SocialNetwork; n: number | null }[] = [];
  for (const network of ["instagram", "facebook"] as const) {
    const kept = fetcher ? undefined : waitingCache.get(waitingKey(establishmentId, network));
    if (kept !== undefined) {
      out.push({ network, n: kept });
      continue;
    }
    const r = await listRecentComments(ctx, establishmentId, network, now, dbx, fetcher);
    if (!r) return []; // rien de relié
    out.push({ network, n: r.error ? null : r.toAnswer });
  }
  return out;
}

const ASIDE = "social.comment_aside",
  BACK = "social.comment_back";

/**
 * Commentaires mis de côté, par publication : le journal fait foi (dernier geste noté), aucun texte du client n'y est copié.
 * Rend la date de la mise de côté.
 */
async function commentsSetAside(organizationId: string, postIds: string[], dbx: DB): Promise<Map<string, Date>> {
  const A = schema.auditLog;
  const out = new Map<string, Date>();
  if (!postIds.length) return out;
  const rows = await dbx
    .select({
      postId: A.entityId,
      action: A.action,
      at: A.createdAt,
      commentId: sql<string | null>`${A.after}->>'commentId'`,
    })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "social_post"),
        inArray(A.entityId, postIds),
        inArray(A.action, [ASIDE, BACK]),
      ),
    )
    .orderBy(A.createdAt);
  for (const r of rows) {
    const key = `${r.postId}:${r.commentId}`;
    if (r.action === ASIDE) out.set(key, r.at);
    else out.delete(key);
  }
  return out;
}

/** Mis de côté, sauf si le client a écrit de nouveau depuis. */
const isSetAside = (aside: Map<string, Date>, postId: string, c: SocialComment) => {
  const at = aside.get(`${postId}:${c.id}`);
  return !!at && !(c.suite && Date.parse(c.suite.createdAt) > at.getTime());
};

/** Met un commentaire de côté (il n'appelle pas de réponse), ou le remet à répondre. Rien ne change sur le réseau. */
export async function setCommentAside(
  ctx: AccessContext,
  input: { postId: string; network: string; commentId: string; aside: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(input.postId) || !isNetwork(input.network) || !/^[\d_]{3,60}$/.test(input.commentId))
    throw new SocialError("Commentaire introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select({ id: P.id, establishmentId: P.establishmentId })
    .from(P)
    .where(and(eq(P.id, input.postId), eq(P.organizationId, ctx.organizationId)));
  if (!p) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, p.establishmentId, dbx);
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: input.aside ? ASIDE : BACK,
    entityType: "social_post",
    entityId: p.id,
    after: { network: input.network, commentId: input.commentId },
  });
  waitingCache.delete(waitingKey(p.establishmentId, input.network));
}

const DEJA_REPONDU = "Ce commentaire a déjà une réponse de votre page : rechargez la page.";

/**
 * Réponse partie d'ALTAIR à l'instant : Meta peut mettre un moment à la rendre dans la liste des réponses. Passé dix minutes,
 * seule la liste de Meta compte (réponse supprimée là-bas : on peut en écrire une autre). Une question posée depuis cette
 * réponse n'est pas retenue (tour 89).
 */
async function vientDeRepondre(
  organizationId: string,
  postId: string,
  comment: SocialComment,
  dbx: DB,
): Promise<boolean> {
  const A = schema.auditLog;
  const [r] = await dbx
    .select({ id: A.id })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "social_post"),
        eq(A.entityId, postId),
        eq(A.action, "social.comment_reply"),
        gte(A.createdAt, sql`now() - interval '10 minutes'`),
        sql`${A.after}->>'commentId' = ${comment.id}`,
        comment.suite ? gte(A.createdAt, new Date(comment.suite.createdAt)) : undefined,
      ),
    )
    .limit(1);
  return !!r;
}

/** Réponse publique à un commentaire d'une publication de l'établissement, écrite par la personne connectée. */
export async function replyToPostComment(
  ctx: AccessContext,
  input: { postId: string; network: string; commentId: string; message: string },
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(input.postId)) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  if (!isNetwork(input.network)) throw new SocialError("Réseau inconnu.");
  const network = input.network;
  const message = input.message.trim();
  if (!message) throw new SocialError("La réponse est vide.");
  if (message.length > COMMENT_MAX_CHARS)
    throw new SocialError(
      `Réponse trop longue : ${message.length.toLocaleString("fr-FR")} caractères, ${COMMENT_MAX_CHARS.toLocaleString("fr-FR")} au plus. Rien n'est envoyé, raccourcissez-la.`,
    );
  const [p] = await dbx
    .select({ id: P.id, establishmentId: P.establishmentId, external: P.external, status: P.status })
    .from(P)
    .where(and(eq(P.id, input.postId), eq(P.organizationId, ctx.organizationId)));
  if (!p || !PUBLISHED.includes(p.status) || !p.external[network]?.id)
    throw new SocialError("Publication introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, p.establishmentId, dbx);
  const c = await engagementConnection(ctx.organizationId, p.establishmentId, dbx, fetcher);
  if (!c) throw new SocialError("Reliez d'abord Facebook et Instagram (Réglages › Connexions).");
  const repondre = async () => {
    // Le commentaire doit bien être sous cette publication (jamais une réponse ailleurs avec le jeton de la page).
    const list = await listComments(c.conn, network, p.external[network]!.id, c.igUsername, fetcher);
    const target = list.find((x) => x.id === input.commentId);
    if (!target) throw new SocialError("Commentaire introuvable sous cette publication (supprimé ?).");
    // Deux clics, deux onglets ou deux personnes : jamais deux réponses de la page au même commentaire (tour 6 Marketing).
    if (target.answered || (await vientDeRepondre(ctx.organizationId, p.id, target, dbx)))
      throw new SocialError(DEJA_REPONDU);
    const id = await replyToComment(c.conn, network, target.id, message, fetcher);
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.comment_reply",
      entityType: "social_post",
      entityId: p.id,
      after: { network, commentId: target.id, replyId: id, message },
    });
    return id;
  };
  try {
    // Lire puis répondre prend une seconde chez Meta : deux téléphones au même instant lisaient tous deux « sans réponse ».
    const r = await siLibre(`commentaire:${p.id}:${network}:${input.commentId}`, repondre);
    if (!r.pris) throw new SocialError("Une réponse à ce commentaire est déjà en train de partir : rechargez la page.");
    waitingCache.delete(waitingKey(p.establishmentId, network));
    return r.valeur;
  } catch (err) {
    if (missingPermission(err)) throw new SocialError(RELINK);
    throw metaMessage(err);
  }
}

/**
 * Recopie une publication photo vers d'autres établissements : une copie « à valider » par établissement (jamais
 * publiée sans sa validation), même date si elle est à venir, sinon demain à la même heure ; texte adapté (nom,
 * quartier). Les photos rangées dans cet établissement deviennent communes à tous : chacun doit pouvoir voir et publier la
 * sienne, et aucun écran ne permettait de les partager avant (C04-449). Une copie déjà faite n'est pas refaite.
 */
export async function copyPostToEstablishments(
  ctx: AccessContext,
  input: { postId: string; establishmentIds: string[] },
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(input.postId)) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, input.postId), eq(P.organizationId, ctx.organizationId)));
  if (!p || p.status === "annule") throw new SocialError("Publication introuvable.", { code: "introuvable" });
  const src = await requireEstablishment(ctx, p.establishmentId, dbx);
  if (!p.mediaIds.length || p.videoId || p.visualId)
    throw new SocialError("Seule une publication faite avec des photos de la photothèque se recopie.");
  const targets = [...new Set(input.establishmentIds)].filter((id) => isUuid(id) && id !== src.id);
  if (!targets.length) throw new SocialError("Choisissez au moins un autre établissement.");
  for (const t of targets)
    if (!canAccessEstablishment(ctx, t))
      throw new SocialError("Établissement non accessible.", { code: "introuvable" });
  const photos = await dbx
    .select({ id: M.id, title: M.title, establishmentId: M.establishmentId })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        inArray(M.id, p.mediaIds),
        isNull(M.archivedAt),
        or(isNull(M.establishmentId), eq(M.establishmentId, src.id)),
      ),
    );
  if (photos.length !== new Set(p.mediaIds).size)
    throw new SocialError(
      "Une photo de cette publication n'est plus dans « Mes photos » : remettez-la avant de recopier.",
    );
  const ests = await dbx
    .select({ id: E.id, name: E.name, city: E.city, postalCode: E.postalCode })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [src.id, ...targets])));
  const byId = new Map(ests.map((x) => [x.id, x]));
  const from = byId.get(src.id)!;
  // Même heure de Paris, aussi quand le changement d'heure est passé entre-temps (ajouter 24 h décalait d'une heure).
  let at = p.scheduledAt;
  for (let d = parisDay(now); at.getTime() < now.getTime() + 3_600_000; d = addDaysIso(d, 1))
    at = parisInstant(d, parisTime(p.scheduledAt));
  // Même date, autre calendrier : une copie tombait le jour de fermeture de l'autre restaurant sans que rien le dise (C04-307).
  const day = parisDay(at),
    shut = new Set<string>();
  for (const t of announcesClosure(p.caption) ? [] : targets)
    if ((await closedDays(ctx.organizationId, t, day, day, dbx)).length) shut.add(t);
  const key = `copie:${p.id}`;
  return dbx.transaction(async (tx) => {
    // Deux appuis en même temps : le second attend et voit les copies du premier (C04-087).
    await unSeulGeste(tx, `recopie:${p.id}`);
    const done = await tx
      .select({ id: P.id, establishmentId: P.establishmentId, status: P.status })
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.source, "manuel"), eq(P.sourceKey, key)))
      .for("update");
    const already = new Set(done.filter((d) => d.status !== "annule").map((d) => d.establishmentId));
    // Une seule ligne par origine : une copie annulée est reprise. En créer une autre échouait, sans explication (C04-401).
    const dropped = new Map(done.filter((d) => d.status === "annule").map((d) => [d.establishmentId, d.id]));
    const created: string[] = [],
      closed: string[] = [];
    let skipped = 0;
    for (const t of targets) {
      const to = byId.get(t);
      if (!to) throw new SocialError("Établissement introuvable.", { code: "introuvable" });
      if (already.has(t)) {
        skipped++;
        continue;
      }
      const caption = adaptCaption(
        p.caption,
        { name: from.name, place: placeName(from.city, from.postalCode) },
        { name: to.name, place: placeName(to.city, to.postalCode) },
      );
      const pb = captionProblems(caption, p.networks, p.kind as "post");
      if (pb.length) throw new SocialError(`${to.name} : ${pb.join(" ")}`);
      const content = {
        kind: p.kind,
        mediaIds: p.mediaIds,
        networks: p.networks,
        caption,
        scheduledAt: at,
        status: "a_valider",
        createdBy: ctx.userId,
      };
      const again = dropped.get(t);
      const [r] = again
        ? await tx
            .update(P)
            .set({
              ...content,
              approvedBy: null,
              approvedAt: null,
              attempts: 0,
              lastError: null,
              external: {},
              updatedAt: now,
            })
            .where(eq(P.id, again))
            .returning({ id: P.id })
        : await tx
            .insert(P)
            .values({
              ...content,
              organizationId: ctx.organizationId,
              establishmentId: t,
              source: "manuel",
              sourceKey: key,
              publicToken: randomBytes(24).toString("base64url"),
            })
            .returning({ id: P.id });
      created.push(r!.id);
      if (shut.has(t)) closed.push(to.name);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "social.post_copy",
        entityType: "social_post",
        entityId: r!.id,
        after: { from: p.id, establishmentId: t, scheduledAt: at.toISOString() },
      });
      await tellPostToApprove(tx, ctx.organizationId, ctx.userId, {
        id: r!.id,
        establishmentId: t,
        from: `Copie d'une publication ${deLieu(from.name)}${shut.has(t) ? ", prévue un jour où votre restaurant est noté fermé" : ""}`,
      });
    }
    const own = photos.filter((m) => m.establishmentId);
    if (created.length)
      for (const m of own) {
        await tx
          .update(M)
          .set({ establishmentId: null })
          .where(and(eq(M.id, m.id), eq(M.organizationId, ctx.organizationId)));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          establishmentId: src.id,
          action: "media.share",
          entityType: "media_asset",
          entityId: m.id,
          before: { establishmentId: m.establishmentId },
          after: { title: m.title, establishmentId: null },
        });
      }
    return { created: created.length, skipped, closed, scheduledAt: at };
  });
}

/** Comptes Instagram comparés de l'établissement (noms sans @). */
export async function getCompetitors(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ competitors: S.competitors })
    .from(S)
    .where(and(eq(S.establishmentId, e.id), eq(S.organizationId, ctx.organizationId)));
  return r?.competitors ?? [];
}

export async function saveCompetitors(ctx: AccessContext, establishmentId: string, raw: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const c = await engagementConnection(ctx.organizationId, e.id, dbx).catch(logged("comptes comparés", null));
  const { ok, bad } = parseUsernames(raw, c?.igUsername ?? null);
  if (bad.length) throw new SocialError(`Nom de compte Instagram invalide : ${bad.slice(0, 3).join(", ")}.`);
  if (ok.length > COMPETITORS_MAX) throw new SocialError(`${COMPETITORS_MAX} comptes au plus.`);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(S)
      .values({ establishmentId: e.id, organizationId: ctx.organizationId, competitors: ok, updatedBy: ctx.userId })
      .onConflictDoUpdate({
        target: S.establishmentId,
        // `updatedBy` reste l'auteur des publications automatiques, qui partent avec ses droits (C04-361).
        set: { competitors: ok, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.competitors_save",
      entityType: "establishment",
      entityId: e.id,
      after: { competitors: ok },
    });
  });
  return ok;
}

export type Benchmark = {
  own: AccountStats | null;
  others: (AccountStats | { username: string; error: string })[];
  findings: string[];
  error: string | null;
};

/** Comparaison en direct (lecture seule) : son compte et les comptes choisis. null = rien de relié. */
export async function getCompetitorBenchmark(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<Benchmark | null> {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const c = await engagementConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!c) return null;
  const names = await getCompetitors(ctx, e.id, dbx);
  if (!c.conn.igUserId)
    return { own: null, others: [], findings: [], error: "Aucun compte Instagram professionnel relié à la page." };
  let own: AccountStats | null = null,
    error: string | null = null;
  try {
    const me = c.igUsername ?? (await instagramProfile(c.conn, fetcher)).username;
    if (me) own = accountStats(await discoverAccount(c.conn, me, fetcher));
    else error = "Votre compte Instagram n'a pas pu être lu : la comparaison se fait sans lui.";
  } catch (err) {
    if (missingPermission(err))
      return {
        own: null,
        others: [],
        findings: [],
        error: "Meta n'autorise pas encore la comparaison : reliez de nouveau la page dans Réglages › Connexions.",
      };
    if (!(err instanceof MetaError)) throw err;
    error = `Votre compte Instagram n'a pas pu être lu : ${err.message}`;
  }
  const others: Benchmark["others"] = [];
  for (const n of names) {
    try {
      others.push(accountStats(await discoverAccount(c.conn, n, fetcher)));
    } catch (err) {
      if (!(err instanceof MetaError)) throw err;
      others.push({ username: n, error: err.message });
    }
  }
  const ok = others.filter((o): o is AccountStats => !("error" in o));
  return { own, others, findings: own ? compareAccounts(own, ok) : [], error };
}

/** Établissements vers lesquels recopier (accessibles, hors celui d'origine). */
export async function copyTargets(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({ id: E.id, name: E.name })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), ne(E.id, establishmentId)))
    .orderBy(ordreNom(E.name));
  return rows.filter((r) => canAccessEstablishment(ctx, r.id));
}
