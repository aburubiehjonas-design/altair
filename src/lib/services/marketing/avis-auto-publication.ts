import { eq, and, lt, gte, inArray, lte, isNotNull, sql, isNull, type SQL } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, hasPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import {
  type GoogleFetcher,
  REPLY_MAX_BYTES,
  getReview as googleGetReview,
  GoogleError,
  starRating,
  updateReply,
} from "@/lib/google/business";
import { levelOf, findForbiddenWords } from "@/lib/reputation/rules";
import { type AutopublishLevels } from "@/lib/db/schema";
import { hasLeftoverMarker, leftoverMarkers } from "@/lib/reputation/reply-safety";
import { PUBLISH_HOURS, MAX_ATTEMPTS, RETRY_DELAYS_MIN } from "@/lib/google/publishing";
import { listingAnswers, REVIEW_GONE, isRejected, replyStateOf } from "@/lib/google/moderation";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { loadAccessContext } from "@/lib/services/core/access";
import { automationState } from "@/lib/services/steering/automation-state";
import { renamedSince } from "@/lib/services/marketing/post-facts";
import { reviewRecipients, reputationPolicyFor } from "@/lib/services/marketing/reputation-policy";
import {
  type Tx,
  isConnected,
  orgConnection,
  locationOf,
  establishmentConnection,
  accessToken,
  safeError,
} from "@/lib/services/marketing/google-connection";
import {
  ALERT_ROLES,
  A,
  orgIsDemo,
  parisHour,
  P,
  settingsRow,
  levelsOf,
  type Pub,
  V,
  heldNegative,
  NEVER_AUTO_REASON,
  bytes,
  sameReply,
  AUTO_REPLY_MAX_AGE_DAYS,
} from "@/lib/services/marketing/avis-auto-commun";

export async function alertBlocked(
  tx: Tx | DB,
  organizationId: string,
  establishmentId: string,
  estName: string,
  reviewId: string,
  rating: number,
  words: string[],
  hold: string[] = [],
) {
  const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
  await notify(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      kind: "avis_alerte",
      title: words.length ? `Réponse automatique bloquée : ${estName}` : `Avis à relire : ${estName}`,
      body: words.length
        ? `Avis ${rating} ★ : mot interdit (« ${words.join(" », « ")} »). Rien n'a été publié ; brouillon à corriger.`
        : hold.length
          ? `Avis ${rating} ★ : ${hold.join(" ; ")}. Rien n'a été publié ; relisez la réponse puis publiez-la.`
          : `Avis ${rating} ★ : réponse trop longue. Rien n'a été publié.`,
      href: `/reputation/${reviewId}`,
    },
  );
}
/** Réponse que plus aucun essai n'enverra : dite aux responsables avec l'abandon lui-même (C16-220, C16-222). */
async function tellAbandoned(
  tx: Tx,
  p: { organizationId: string; establishmentId: string; reviewId: string },
  body: string,
) {
  const people = await reviewRecipients(tx, p.organizationId, p.establishmentId, ALERT_ROLES);
  await notify(
    tx,
    p.organizationId,
    people.map((x) => x.id),
    {
      kind: "avis_alerte",
      title: "Échec de publication d'une réponse sur Google",
      establishmentId: p.establishmentId,
      body,
      href: `/reputation/${p.reviewId}`,
    },
  );
}
/** Réponses au plus par organisation et par passe d'une minute (2 appels Google chacune, quota de 300 par minute). */
const PASS_MAX = 100;
/** Accès refusé par Google sur la fiche : les réponses attendent, nouvel essai dans une heure. */
const NO_ACCESS_RETRY_MINUTES = 60;
export interface PublishResult {
  published: number;
  failed: number;
  skipped: number;
  blocked: number;
  paused: boolean;
  outsideHours: boolean;
  demo: boolean;
}

/** Contexte de la personne qui a activé la publication, si elle peut encore gérer les avis de cet établissement. */
async function enablerContext(row: typeof A.$inferSelect, dbx: DB): Promise<AccessContext | null> {
  if (!row.enabledBy) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, row.enabledBy));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(row.enabledBy, row.organizationId, dbx);
  if (!ctx || !hasPermission(ctx, "reviews.manage") || !canAccessEstablishment(ctx, row.establishmentId)) return null;
  return ctx;
}

/** Droits de la personne qui a demandé « Répondre à tous les anciens avis » (compte actif, gère toujours les avis). */
async function requesterContext(userId: string, organizationId: string, dbx: DB): Promise<AccessContext | null> {
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  return ctx && hasPermission(ctx, "reviews.manage") ? ctx : null;
}

/**
 * Publie les réponses dues d'une organisation (8 h – 22 h, heure de Paris). Rien en démonstration ni pendant l'arrêt d'urgence.
 * Réservation atomique de chaque publication (jamais deux PUT pour un même avis, même avec deux passes en parallèle).
 */
export async function publishDueReplies(
  organizationId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<PublishResult> {
  const res: PublishResult = {
    published: 0,
    failed: 0,
    skipped: 0,
    blocked: 0,
    paused: false,
    outsideHours: false,
    demo: false,
  };
  if (await orgIsDemo(organizationId, dbx)) {
    res.demo = true;
    return res;
  }
  if ((await automationState(organizationId, dbx)).paused) {
    res.paused = true;
    return res;
  }
  const h = parisHour(now);
  if (h < PUBLISH_HOURS.from || h >= PUBLISH_HOURS.to) {
    res.outsideHours = true;
    return res;
  }
  // Publication interrompue (processus arrêté pendant l'appel) : nouvel essai, la relecture chez Google évite le doublon (K-225).
  await dbx
    .update(P)
    .set({
      status: "failed",
      lastError: "Publication interrompue : vérification chez Google au prochain essai.",
      nextAttemptAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(P.organizationId, organizationId),
        eq(P.status, "publishing"),
        lt(P.updatedAt, new Date(now.getTime() - 30 * 60_000)),
        lt(P.attempts, MAX_ATTEMPTS),
      ),
    );
  // Interrompue au dernier essai : elle restait « en cours » pour toujours, sans possibilité de la reprendre.
  // Elle passait ensuite « en échec » sans que personne ne soit prévenu (C16-222).
  const lost =
    "Publication interrompue au dernier essai : vérifiez l'avis sur Google, puis publiez de nouveau si besoin.";
  await dbx.transaction(async (tx) => {
    const ended = await tx
      .update(P)
      .set({
        status: "failed",
        lastError: lost,
        nextAttemptAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(P.organizationId, organizationId),
          eq(P.status, "publishing"),
          lt(P.updatedAt, new Date(now.getTime() - 30 * 60_000)),
          gte(P.attempts, MAX_ATTEMPTS),
        ),
      )
      .returning({ organizationId: P.organizationId, establishmentId: P.establishmentId, reviewId: P.reviewId });
    for (const p of ended) await tellAbandoned(tx, p, lost);
  });
  await retirerTropTard(organizationId, now, dbx);
  const isDue = and(
    eq(P.organizationId, organizationId),
    inArray(P.status, ["scheduled", "failed"]),
    lte(P.nextAttemptAt, now),
    lt(P.attempts, MAX_ATTEMPTS),
  );
  const waiting = await dbx.selectDistinct({ id: P.establishmentId }).from(P).where(isDue);
  if (!waiting.length || !isConnected(await orgConnection(organizationId, dbx))) return res;
  /**
   * Seulement les établissements qui peuvent publier, chacun avec sa part de la passe : des réponses en attente d'une fiche
   * déliée ou d'une publication automatique en pause prenaient toutes les places, et celles des autres ne partaient jamais.
   */
  const open: { id: string; row: typeof A.$inferSelect | null }[] = [];
  for (const { id } of waiting) {
    if (!locationOf(await establishmentConnection(organizationId, id, dbx))) continue;
    const row = await settingsRow(organizationId, id, dbx);
    open.push({ id, row: row && !row.pausedReason ? row : null });
  }
  const share = Math.max(10, Math.floor(PASS_MAX / Math.max(1, open.length)));
  let token: string | null = null;
  const requesters = new Map<string, AccessContext | null>();
  for (const { id: establishmentId, row } of open) {
    const pubs = await dbx
      .select()
      .from(P)
      .where(and(isDue, eq(P.establishmentId, establishmentId), row ? undefined : isNotNull(P.requestedBy)))
      .orderBy(P.nextAttemptAt)
      .limit(share);
    // Publication automatique des nouveaux avis : réglage de l'établissement et droits de la personne qui l'a activée.
    const auto = pubs.filter((p) => !p.requestedBy);
    const bulk = pubs.filter((p) => p.requestedBy);
    let autoCtx: AccessContext | null = null,
      levels: AutopublishLevels | null = null;
    if (auto.length && row) {
      autoCtx = await enablerContext(row, dbx);
      if (!autoCtx)
        await pauseFor(
          dbx,
          row,
          "La personne qui a activé la publication automatique n'a plus les droits sur les avis de cet établissement : réactivez-la.",
        );
      else levels = levelsOf(row);
    }
    const work: { p: Pub; ctx: AccessContext; levels: AutopublishLevels | null }[] = [];
    const orphans: string[] = [];
    if (autoCtx && levels) for (const p of auto) work.push({ p, ctx: autoCtx, levels });
    // « Répondre à tous les anciens avis » (v0.329) : publié avec les droits de la personne qui a appuyé, relus à chaque passe.
    for (const p of bulk) {
      const uid = p.requestedBy!;
      if (!requesters.has(uid)) requesters.set(uid, await requesterContext(uid, organizationId, dbx));
      const ctx = requesters.get(uid);
      if (ctx && canAccessEstablishment(ctx, establishmentId)) work.push({ p, ctx, levels: null });
      else orphans.push(p.id);
    }
    if (orphans.length) await cancelOrphans(dbx, organizationId, establishmentId, orphans, now);
    if (!work.length) continue;
    if (!token) {
      try {
        token = await accessToken(organizationId, dbx, f, now);
      } catch (e) {
        console.error("[google] jeton", safeError(e));
        return res;
      }
    }
    for (const w of work) {
      let r: Issue;
      try {
        r = await publishOne(w.p, w.ctx, w.levels, token, now, dbx, f);
      } catch (e) {
        // Une réponse qui ne s'enregistre pas ne retient jamais les suivantes ; déjà partie, elle sera relue chez Google.
        console.error("[avis Google] publication", w.p.id, safeError(e));
        res.failed++;
        continue;
      }
      if (r === "stop") {
        res.paused = true;
        return res;
      }
      // Google limite le débit, refuse l'accès ou ne répond plus : insister ferait échouer toutes les réponses suivantes.
      if (r === "google_down") {
        res.failed++;
        return res;
      }
      if (r === "no_access") {
        res.failed++;
        break;
      }
      if (r) res[r]++;
    }
  }
  return res;
}

/** Réponses en attente retirées, avec un seul message par restaurant. */
async function cancelReplies(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  which: SQL | undefined,
  now: Date,
  say: { lastError: string; title: string; body: string },
) {
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({ status: "cancelled", lastError: say.lastError, nextAttemptAt: null, updatedAt: now })
      .where(
        and(
          eq(P.organizationId, organizationId),
          eq(P.establishmentId, establishmentId),
          inArray(P.status, ["scheduled", "failed"]),
          which,
        ),
      )
      .returning({ id: P.id });
    if (!done.length) return;
    const people = await reviewRecipients(tx, organizationId, establishmentId, ALERT_ROLES);
    const { title, body } = say;
    const href = `/reputation?${new URLSearchParams({ e: establishmentId, f: "a_repondre" })}`;
    // Les réponses partent par petits paquets : le message d'avant, encore non lu, est remplacé.
    await settleNotifications(tx, organizationId, { kinds: ["avis_alerte"], title, href });
    await notify(
      tx,
      organizationId,
      people.map((x) => x.id),
      { kind: "avis_alerte", title, body, href, establishmentId },
    );
  });
}

/** Personne partie ou sans droit : ses réponses en attente s'annulent, et un seul message le dit (C16-222). */
const cancelOrphans = (dbx: DB, organizationId: string, establishmentId: string, ids: string[], now: Date) =>
  cancelReplies(dbx, organizationId, establishmentId, inArray(P.id, ids), now, {
    lastError: "La personne qui a demandé ces réponses n'a plus les droits sur les avis : rien n'a été publié.",
    title: "Réponses aux avis annulées : la personne n'a plus accès",
    body: "La personne qui avait demandé ces réponses n'a plus les droits sur les avis. Rien n'a été publié à sa place : ces avis attendent de nouveau une réponse.",
  });

/**
 * Réponses bloquées plus de 7 jours après l'heure prévue (module masqué, fiche refusée, arrêt d'urgence) : elles ne partent
 * pas toutes d'un coup au retour (C07-219). Les avis redeviennent « à répondre ».
 */
async function retirerTropTard(organizationId: string, now: Date, dbx: DB) {
  const late = and(
    isNotNull(P.nextAttemptAt),
    lt(P.scheduledFor, new Date(now.getTime() - AUTO_REPLY_MAX_AGE_DAYS * 86_400_000)),
  );
  const places = await dbx
    .selectDistinct({ id: P.establishmentId })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), inArray(P.status, ["scheduled", "failed"]), late));
  for (const { id } of places)
    await cancelReplies(dbx, organizationId, id, late, now, {
      lastError: `Restée en attente plus de ${AUTO_REPLY_MAX_AGE_DAYS} jours : ALTAIR ne l'envoie pas en retard.`,
      title: "Réponses aux avis non envoyées à temps",
      body: `Elles attendaient depuis plus de ${AUTO_REPLY_MAX_AGE_DAYS} jours : rien n'est parti en retard. Relisez ces avis, puis répondez.`,
    });
}

async function pauseFor(dbx: DB, row: typeof A.$inferSelect, reason: string) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(A)
      .set({ pausedReason: reason, updatedAt: new Date() })
      .where(eq(A.establishmentId, row.establishmentId));
    const people = await reviewRecipients(tx, row.organizationId, row.establishmentId, ["owner", "admin"]);
    await notify(
      tx,
      row.organizationId,
      people.map((p) => p.id),
      {
        kind: "avis_alerte",
        title: "Publication automatique des avis en pause",
        body: reason,
        href: "/reputation/reponses",
        establishmentId: row.establishmentId,
      },
    );
    await writeAudit(tx, {
      organizationId: row.organizationId,
      userId: null,
      action: "review.autopublish_paused",
      entityType: "establishment",
      entityId: row.establishmentId,
      after: { reason },
    });
  });
}

/** Modification non envoyée : la réponse en ligne n'est plus celle que la personne avait relue. */
export const REPLY_CHANGED =
  "La réponse a changé sur Google entre-temps : votre modification n'a pas été envoyée. Relisez la version en ligne.";

/** Réservation atomique, arrêt d'urgence relu dans la même transaction. */
const reserver = (p: Pub, now: Date, dbx: DB) =>
  dbx.transaction(async (tx) => {
    const [st] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, p.organizationId));
    if (st?.paused) return "stop" as const;
    const [c] = await tx
      .update(P)
      .set({ status: "publishing", attempts: sql`${P.attempts} + 1`, updatedAt: now })
      .where(
        and(
          eq(P.id, p.id),
          inArray(P.status, ["scheduled", "failed"]),
          lte(P.nextAttemptAt, now),
          lt(P.attempts, MAX_ATTEMPTS),
          // Corrigée depuis la lecture du début de passe (C12-055) : l'ancien texte ne part pas, la nouvelle version attend
          // la passe suivante (une minute), avec les droits de la personne qui l'a corrigée.
          sql`date_trunc('milliseconds', ${P.updatedAt}) = ${p.updatedAt}`,
        ),
      )
      .returning();
    return c ?? null;
  });

type Issue = "published" | "failed" | "skipped" | "blocked" | "stop" | "google_down" | "no_access" | null;
/** Essai en cours : la réponse réservée, au nom de qui elle part, et le nombre d'essais avec celui-ci. */
type Essai = { p: Pub; ctx: AccessContext; attempts: number; now: Date; dbx: DB };
/** L'avis tel qu'enregistré dans ALTAIR, et ce que la réponse a le droit de remplacer. */
type Vise = { review: typeof V.$inferSelect; marked: boolean; editing: boolean; correcting: boolean };

/** Fin de l'essai. Renvoie false si la réponse avait été annulée pendant l'appel. */
async function finir(
  { p, ctx, attempts, dbx }: Essai,
  status: "published" | "failed" | "skipped" | "blocked" | "cancelled" | "scheduled",
  extra: Partial<Pub> = {},
  review: Partial<typeof V.$inferSelect> | null = null,
  replacing: string | null = null,
  abandoned = false,
) {
  return dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(P)
      .set({
        status,
        updatedAt: new Date(),
        ...(["published", "skipped", "cancelled"].includes(status) ? { replaces: null } : {}),
        ...extra,
      })
      // Annulée pendant l'appel (fiche Google changée, C12-055) : elle le reste, sauf si elle est vraiment en ligne.
      .where(and(eq(P.id, p.id), status === "published" ? undefined : eq(P.status, "publishing")))
      .returning({ id: P.id });
    if (!done) return false;
    // Jamais d'écrasement d'une réponse déjà enregistrée dans ALTAIR (saisie à la main pendant la publication, par exemple).
    if (review)
      await tx
        .update(V)
        .set(review)
        .where(
          and(
            eq(V.id, p.reviewId),
            eq(V.organizationId, p.organizationId),
            replacing === null ? isNull(V.replyText) : eq(V.replyText, replacing),
          ),
        );
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: ctx.userId,
      action: "review.autopublish",
      entityType: "review",
      entityId: p.reviewId,
      after: { status, attempts, error: extra.lastError ?? null, blockedWords: extra.blockedWords ?? null },
    });
    // Plus aucun essai : l'alerte part avec l'abandon (C16-220).
    if (abandoned) {
      await tellAbandoned(tx, p, extra.lastError ?? "");
    }
    return true;
  });
}

function viser(p: Pub, review: typeof V.$inferSelect): Vise {
  // Correction d'une réponse publiée avec un marqueur (« @[Prénom] ») : demandée par une personne, elle remplace l'ancienne.
  const marked = !!p.requestedBy && hasLeftoverMarker(review.replyText);
  // Réponse en ligne modifiée par une personne : elle remplace celle qu'elle avait sous les yeux, jamais une autre.
  const editing = !!p.requestedBy && !!p.replaces;
  const correcting = marked || (editing && review.replyText === p.replaces);
  return { review, marked, editing, correcting };
}

/** Ce qui interdit l'envoi sans interroger Google : réglage de la note, réponse déjà là, note changée, mots interdits. */
async function refusAvantEnvoi(
  essai: Essai,
  { review, editing, correcting }: Vise,
  levels: AutopublishLevels | null,
): Promise<Issue | undefined> {
  const { p, ctx, dbx } = essai;
  // Avis 1-2 ★ dont la note n'a pas « Publier toute seule » (ou prévu avant la v0.611.4) : retenu, à relire.
  if (levels && heldNegative(review.rating, levels)) {
    await finir(essai, "blocked", { lastError: `À relire : ${NEVER_AUTO_REASON}.`, nextAttemptAt: null });
    return "blocked";
  }
  // Réponse demandée à la main (anciens avis) : publiée quel que soit le réglage de la publication automatique.
  if (levels && !levels[levelOf(review.rating)].enabled) {
    await finir(essai, "cancelled", {
      lastError: "Publication automatique désactivée pour cette note.",
      nextAttemptAt: null,
    });
    return "skipped";
  }
  if (review.replyText && !correcting) {
    // La modification d'une personne qui ne part pas lui est dite, comme un échec.
    await finir(
      essai,
      "skipped",
      { lastError: editing ? REPLY_CHANGED : "Réponse déjà enregistrée dans ALTAIR.", nextAttemptAt: null },
      null,
      null,
      editing,
    );
    return "skipped";
  }
  // Réponse rédigée pour une autre note (avis modifié) : jamais publiée telle quelle (la synchronisation la refait pour la nouvelle note).
  if (review.rating !== p.rating) {
    await finir(
      essai,
      "cancelled",
      {
        lastError: `Note de l'avis modifiée (${p.rating} ★ → ${review.rating} ★) : réponse non publiée.`,
        nextAttemptAt: null,
      },
      null,
      null,
      !!p.requestedBy,
    );
    return "skipped";
  }
  // Mots interdits revérifiés avec les réglages du moment.
  const words = (await reputationPolicyFor(ctx, [p.establishmentId], dbx)).get(p.establishmentId)!.forbiddenWords;
  const bad = findForbiddenWords(p.text, words);
  // v0.611.4 : un marqueur resté tel quel (« @[Prénom] ») n'est jamais publié, même dans un texte modifié à la main.
  const markers = leftoverMarkers(p.text);
  // Signature et texte préparés sous l'ancien nom du restaurant (tour 187).
  const renamed =
    !p.requestedBy && (await renamedSince(p.organizationId, p.establishmentId, { text: p.text, at: p.createdAt }, dbx));
  if (bad.length || markers.length || renamed || bytes(p.text) > REPLY_MAX_BYTES) {
    const bloquee = await finir(essai, "blocked", {
      blockedWords: bad.length ? bad : null,
      lastError: bad.length
        ? "Mot interdit dans la réponse."
        : markers.length
          ? `À relire : marqueur non remplacé (${markers.slice(0, 2).join(", ")}).`
          : renamed
            ? "À relire : la réponse porte l'ancien nom du restaurant."
            : `Réponse de plus de ${REPLY_MAX_BYTES} octets.`,
      nextAttemptAt: null,
    });
    // Annulée entre-temps par quelqu'un : plus rien à relire, donc pas de sonnerie.
    if (!bloquee) return "skipped";
    const [est] = await dbx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, p.establishmentId));
    await alertBlocked(
      dbx,
      p.organizationId,
      p.establishmentId,
      est?.name ?? "établissement",
      p.reviewId,
      review.rating,
      bad,
      markers.length ? [`marqueur non remplacé (${markers[0]})`] : renamed ? ["ancien nom du restaurant"] : [],
    );
    return "blocked";
  }
  return undefined;
}

/** Relecture chez Google juste avant l'envoi : avis supprimé, réponse déjà présente, note changée, arrêt d'urgence. */
async function refusApresRelecture(
  essai: Essai,
  { review, marked, editing, correcting }: Vise,
  externalName: string,
  token: string,
  f?: GoogleFetcher,
): Promise<Issue | undefined> {
  const { p, ctx, attempts, now, dbx } = essai;
  // Jamais d'écrasement : updateReply remplace une réponse existante, on relit donc l'avis chez Google.
  let g: Record<string, unknown>;
  try {
    g = await googleGetReview(token, externalName, f);
  } catch (e) {
    if (!(e instanceof GoogleError) || e.status !== 404) throw e;
    // 404 sur l'avis : la fiche répond-elle ? Oui → l'avis a été supprimé chez Google, rien à publier ni à corriger.
    if (!(await listingAnswers(token, externalName, now, f))) {
      throw new GoogleError(
        "Fiche Google introuvable ou non vérifiée : vérifiez la connexion dans Réglages › Connexions.",
        404,
        false,
        "no_access",
        "listing",
      );
    }
    await finir(essai, "skipped", { lastError: REVIEW_GONE, nextAttemptAt: null });
    return "skipped";
  }
  const existing = (g.reviewReply ?? null) as { comment?: unknown; updateTime?: unknown } | null;
  if (
    existing &&
    typeof existing.comment === "string" &&
    existing.comment.trim() &&
    // Réponse refusée par Google (invisible) : la nouvelle la remplace.
    !isRejected(replyStateOf(g)) &&
    !(marked && hasLeftoverMarker(existing.comment)) &&
    !(editing && sameReply(existing.comment, p.replaces!))
  ) {
    // Notre réponse est déjà arrivée chez Google (essai interrompu juste après l'envoi) : c'est une réussite, pas un conflit.
    if (sameReply(existing.comment, p.text)) {
      await finir(
        essai,
        "published",
        { publishedAt: now, googleReplyState: replyStateOf(g)?.state ?? null, lastError: null, nextAttemptAt: null },
        { replyText: p.text, repliedAt: now, repliedBy: ctx.userId, replyOrigin: "auto" },
        correcting ? review.replyText : null,
      );
      return "published";
    }
    const at = new Date(typeof existing.updateTime === "string" ? existing.updateTime : now.toISOString());
    await finir(
      essai,
      "skipped",
      {
        lastError: editing ? REPLY_CHANGED : "Réponse déjà présente sur Google.",
        nextAttemptAt: null,
      },
      {
        replyText: existing.comment.trim().slice(0, 5000),
        repliedAt: Number.isNaN(at.getTime()) ? now : at,
        repliedBy: null,
        replyOrigin: "google",
      },
      correcting ? review.replyText : null,
      editing,
    );
    return "skipped";
  }
  // Note changée chez Google depuis la dernière synchronisation (ou illisible) : rien n'est publié ; nouvel essai plus tard,
  // la synchronisation aura entre-temps refait la réponse pour la nouvelle note.
  const googleStars = starRating(g.starRating);
  if (googleStars !== p.rating) {
    const final = attempts >= MAX_ATTEMPTS;
    await finir(
      essai,
      "failed",
      {
        lastError: googleStars
          ? `Note modifiée sur Google (${p.rating} ★ → ${googleStars} ★) : réponse non publiée.`
          : "Note de l'avis illisible chez Google : réponse non publiée.",
        nextAttemptAt: final ? null : new Date(now.getTime() + 30 * 60_000),
      },
      null,
      null,
      final,
    );
    return "skipped";
  }
  // Arrêt d'urgence déclenché pendant la passe : on remet la publication en attente, sans compter l'essai.
  if ((await automationState(p.organizationId, dbx)).paused) {
    await finir(essai, "scheduled", { attempts: attempts - 1 });
    return "stop";
  }
  // Réponse enregistrée dans ALTAIR pendant la relecture chez Google : la publication automatique s'efface devant elle.
  const [now2] = await dbx
    .select({ replyText: V.replyText })
    .from(V)
    .where(and(eq(V.id, p.reviewId), eq(V.organizationId, p.organizationId)));
  if (!now2 || (now2.replyText && !(correcting && now2.replyText === review.replyText))) {
    await finir(essai, "skipped", { lastError: "Réponse déjà enregistrée dans ALTAIR.", nextAttemptAt: null });
    return "skipped";
  }
  return undefined;
}

/** Google refuse ou ne répond pas : attendre, réessayer plus tard ou abandonner en le disant. */
async function envoiRate(essai: Essai, e: unknown): Promise<Issue> {
  const { p, attempts, now, dbx } = essai;
  if (e instanceof GoogleError && e.code === "no_access") {
    await deferAll(p, attempts, safeError(e), now, dbx, e.detail === "listing");
    return "no_access";
  }
  const retry = e instanceof GoogleError ? e.retryable : true;
  const final = !retry || attempts >= MAX_ATTEMPTS;
  const next = final ? null : new Date(now.getTime() + (RETRY_DELAYS_MIN[attempts - 1] ?? 720) * 60_000);
  await finir(essai, "failed", { lastError: safeError(e), nextAttemptAt: next }, null, null, final);
  const down = e instanceof GoogleError && e.retryable && (e.status === null || e.status < 500);
  return down ? "google_down" : "failed";
}

/**
 * Un essai de publication. Renvoie le compteur à incrémenter, null (rien fait), "stop" (arrêt d'urgence), "google_down"
 * (panne commune à tout le compte : la passe s'arrête) ou "no_access" (accès refusé ou fiche introuvable : cet établissement attend).
 */
async function publishOne(
  p: Pub,
  ctx: AccessContext,
  levels: AutopublishLevels | null,
  token: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<Issue> {
  const claimed = await reserver(p, now, dbx);
  if (claimed === "stop") return "stop";
  if (!claimed) return null;
  const essai: Essai = { p, ctx, attempts: claimed.attempts, now, dbx };
  const [review] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, p.reviewId), eq(V.organizationId, p.organizationId)));
  if (!review) return null;
  const vise = viser(p, review);
  const refus = await refusAvantEnvoi(essai, vise, levels);
  if (refus !== undefined) return refus;
  if (!review.externalName) {
    await finir(essai, "failed", {
      lastError: "Avis sans identifiant Google : publication impossible.",
      nextAttemptAt: null,
    });
    return "failed";
  }
  let sent: Awaited<ReturnType<typeof updateReply>>;
  try {
    const relu = await refusApresRelecture(essai, vise, review.externalName, token, f);
    if (relu !== undefined) return relu;
    sent = await updateReply(token, review.externalName, p.text, f);
  } catch (e) {
    return envoiRate(essai, e);
  }
  // Hors du `try` : en ligne chez Google, une panne d'enregistrement ici n'est pas un refus. La réponse reste « en cours »
  // et la relecture chez Google la retrouve.
  await finir(
    essai,
    "published",
    { publishedAt: now, googleReplyState: sent.state, lastError: null, nextAttemptAt: null },
    { replyText: p.text, repliedAt: now, repliedBy: ctx.userId, replyOrigin: "auto" },
    vise.correcting ? review.replyText : null,
  );
  return "published";
}

/**
 * Accès refusé par Google (droits de la fiche ou API fermée) ou fiche introuvable (suspendue, à revalider) : ce n'est la faute d'aucune réponse. Aucune n'est abandonnée ;
 * toutes celles de l'établissement attendent une heure, et une seule alerte part (avant : un échec définitif et une alerte par
 * réponse, soit des centaines pour « Répondre à tous les anciens avis »).
 */
async function deferAll(p: Pub, attempts: number, message: string, now: Date, dbx: DB, noListing: boolean) {
  const next = new Date(now.getTime() + NO_ACCESS_RETRY_MINUTES * 60_000);
  await dbx.transaction(async (tx) => {
    // Déjà en attente pour la même raison : l'alerte est partie, une réponse ajoutée entre-temps n'en envoie pas une autre.
    const [told] = await tx
      .select({ id: P.id })
      .from(P)
      .where(
        and(
          eq(P.organizationId, p.organizationId),
          eq(P.establishmentId, p.establishmentId),
          inArray(P.status, ["scheduled", "failed", "publishing"]),
          isNotNull(P.nextAttemptAt),
          eq(P.lastError, message),
        ),
      )
      .limit(1);
    await tx
      .update(P)
      .set({ status: "failed", attempts: attempts - 1, lastError: message, nextAttemptAt: next, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing")));
    const others = await tx
      .update(P)
      .set({ lastError: message, nextAttemptAt: next, updatedAt: now })
      .where(
        and(
          eq(P.organizationId, p.organizationId),
          eq(P.establishmentId, p.establishmentId),
          inArray(P.status, ["scheduled", "failed"]),
          lte(P.nextAttemptAt, now),
        ),
      )
      .returning({ id: P.id });
    if (told) return;
    const people = await reviewRecipients(tx, p.organizationId, p.establishmentId, ALERT_ROLES);
    await notify(
      tx,
      p.organizationId,
      people.map((x) => x.id),
      {
        kind: "avis_alerte",
        title: `Réponses aux avis en attente : ${noListing ? "fiche Google introuvable" : "accès refusé par Google"}`,
        establishmentId: p.establishmentId,
        body: `${message} Rien n'est perdu : ALTAIR réessaie toutes les heures.`,
        href: "/reputation",
      },
    );
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "review.autopublish_waiting",
      entityType: "establishment",
      entityId: p.establishmentId,
      after: { waiting: others.length + 1, error: message },
    });
  });
}
