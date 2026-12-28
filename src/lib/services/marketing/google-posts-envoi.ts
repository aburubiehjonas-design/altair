import { reviewLanguage } from "@/lib/reputation/reply-safety";
import { moduleOuvert } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { eq, and, isNull, sql, asc, inArray, lte, lt } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import {
  type LocalPostInput,
  type LocalPostTopic,
  type LocalPostAction,
  type GoogleFetcher,
  listLocalPosts,
  createLocalPost,
  updateLocalPostText,
  GoogleError,
} from "@/lib/google/business";
import { inPublishHours, MAX_ATTEMPTS, passClock, retryAt } from "@/lib/google/publishing";
import { type GooglePostStatus, postProblems } from "@/lib/google-posts/rules";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { parisDay } from "@/lib/social/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { automationState } from "@/lib/services/steering/automation-state";
import { newsByHand } from "@/lib/services/marketing/deja-annonce";
import { ALREADY_TOLD, mentionsMoment, quotesReview } from "@/lib/social/deja-dit";
import { HELD_FOR, noLongerTrue } from "@/lib/services/marketing/post-facts";
import {
  googleConfigured,
  isConnected,
  orgConnection,
  locationOf,
  establishmentConnection,
  accessToken,
  safeError,
} from "@/lib/services/marketing/google-connection";
import {
  P,
  AWAITING_GOOGLE,
  settingsRow,
  alert,
  type Settings,
  S,
  MAX_LATE_HOURS,
  forbiddenFor,
  liveBookingLink,
  AWAITING_API,
} from "@/lib/services/marketing/google-posts-commun";
import {
  activeCtx,
  expireGoogleDrafts,
  generateGooglePostDrafts,
} from "@/lib/services/marketing/google-posts-brouillons";

/* ──────────────── Publication (planificateur) ──────────────── */

type DuePost = typeof P.$inferSelect;
/** Envois à Google par passe ; les suivantes partent à la passe d'après. */
const SENDS_PER_PASS = 200;
export interface GooglePostPublishResult {
  published: number;
  failed: number;
  waiting: number;
  blocked: number;
  reconciled: number;
  paused: number;
  outsideHours: boolean;
}

const inputOf = (p: DuePost, imageUrl: string | null, language: string): LocalPostInput => ({
  topicType: p.topicType as LocalPostTopic,
  summary: p.summary,
  languageCode: language,
  cta: p.ctaType ? { type: p.ctaType as LocalPostAction, url: p.ctaUrl } : null,
  event:
    p.eventTitle && p.eventStartDate && p.eventEndDate
      ? {
          title: p.eventTitle,
          startDate: p.eventStartDate,
          startTime: p.eventStartTime,
          endDate: p.eventEndDate,
          endTime: p.eventEndTime,
        }
      : null,
  offer:
    p.topicType === "OFFER"
      ? { couponCode: p.offerCoupon, redeemOnlineUrl: p.offerUrl, termsConditions: p.offerTerms }
      : null,
  imageUrl,
});

/**
 * Publie les actualités dues (8 h – 22 h, Paris), organisation par organisation. Rien pour une organisation de démonstration ou
 * suspendue ; arrêt d'urgence relu avant chaque envoi. Sans accès Google : « en attente d'accès », aucun essai consommé.
 */
export async function publishDueGooglePosts(
  now = new Date(),
  appUrl: string | null,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<GooglePostPublishResult> {
  const res: GooglePostPublishResult = {
    published: 0,
    failed: 0,
    waiting: 0,
    blocked: 0,
    reconciled: 0,
    paused: 0,
    outsideHours: false,
  };
  if (!inPublishHours(now)) {
    res.outsideHours = true;
    return res;
  }
  const clock = passClock(now);
  const O = schema.organizations;
  const stale = new Date(now.getTime() - 30 * 60_000);
  // Sans l'image ni limite ici : une actualité en attente d'accès ne retient jamais les suivantes (C12-041). L'actualité
  // complète est relue une par une, juste avant son envoi.
  const rows = await dbx
    .select({
      p: {
        id: P.id,
        organizationId: P.organizationId,
        establishmentId: P.establishmentId,
        status: P.status,
        lastError: P.lastError,
        updatedAt: P.updatedAt,
      },
    })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(
      and(
        eq(O.isDemo, false),
        moduleOuvert(P.organizationId, "marketing"), // C16-168
        sql`((${P.status} IN ('planifie', 'echec') AND ${P.nextAttemptAt} <= ${now} AND ${P.attempts} < ${MAX_ATTEMPTS})
      OR (${P.status} = 'publishing' AND ${P.updatedAt} < ${stale}))`,
      ),
    )
    .orderBy(asc(P.nextAttemptAt));
  type Due = (typeof rows)[number]["p"];
  let sends = 0;
  const byOrg = new Map<string, Due[]>();
  for (const { p } of rows) byOrg.set(p.organizationId, [...(byOrg.get(p.organizationId) ?? []), p]);
  for (const [organizationId, posts] of byOrg) {
    if ((await automationState(organizationId, dbx)).paused) {
      res.paused++;
      continue;
    }
    const connected = googleConfigured() && isConnected(await orgConnection(organizationId, dbx));
    let token: string | null = null,
      tokenError: string | null = null;
    const byEst = new Map<string, Due[]>();
    for (const p of posts) byEst.set(p.establishmentId, [...(byEst.get(p.establishmentId) ?? []), p]);
    for (const [establishmentId, list] of byEst) {
      const loc = locationOf(await establishmentConnection(organizationId, establishmentId, dbx));
      const wait = async (p: Due, msg: string) => {
        if (p.status === "publishing") return giveUpUnverified(p, now, dbx);
        if (p.lastError !== msg)
          await dbx
            .update(P)
            .set({ lastError: msg, updatedAt: now })
            .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])));
        res.waiting++;
      };
      if (!connected || !loc) {
        for (const p of list) await wait(p, AWAITING_GOOGLE);
        continue;
      }
      if (!token && !tokenError) {
        try {
          token = await accessToken(organizationId, dbx, f, now);
        } catch (e) {
          tokenError = safeError(e);
        }
      }
      if (!token) {
        for (const p of list) await wait(p, `En attente d'accès Google : ${tokenError ?? "jeton indisponible"}`);
        continue;
      }
      const st = await settingsRow(organizationId, establishmentId, dbx);
      for (const { id, status: was } of list) {
        if (sends >= SENDS_PER_PASS) return res;
        const at = clock();
        if (!inPublishHours(at)) {
          res.outsideHours = true;
          return res;
        }
        const [p] = await dbx.select().from(P).where(eq(P.id, id));
        // Annulée ou reprise par une personne depuis le début de la passe.
        if (!p || p.status !== was) continue;
        sends++;
        let r: Awaited<ReturnType<typeof publishOne>> | "reconciled";
        try {
          r =
            p.status === "publishing"
              ? await reconcile(p, token, loc, at, dbx, f)
              : await publishOne(p, st, token, loc, appUrl, at, dbx, f);
        } catch (e) {
          // Une actualité en erreur ne retient jamais celles des autres établissements ; déjà partie, `reconcile` la retrouvera.
          console.error("[actualités Google] publication", p.id, safeError(e));
          res.failed++;
          continue;
        }
        if (r === "stop") {
          res.paused++;
          break;
        }
        if (r) res[r]++;
      }
    }
  }
  return res;
}

/** Même texte, aux espaces près (doubles, insécables, retours à la ligne) : mal reconnue, l'actualité partait une seconde fois. */
const sameText = (a: string | null | undefined, b: string) => {
  const n = (t: string) => t.normalize("NFC").replace(/\s+/g, " ").trim();
  return n(a ?? "") === n(b);
};

/**
 * Envoi interrompu que Google ne laisse pas vérifier (droits retirés, fiche introuvable, compte à relier) : après un jour,
 * l'actualité n'est plus « en cours » sans fin. ALTAIR ne la renvoie pas et dit de regarder la fiche : elle y est peut-être.
 */
async function giveUpUnverified(
  p: Pick<DuePost, "id" | "organizationId" | "establishmentId" | "updatedAt">,
  now: Date,
  dbx: DB,
) {
  if (now.getTime() - p.updatedAt.getTime() < MAX_LATE_HOURS * 3_600_000) return;
  const reason =
    "Envoi interrompu, et Google ne laisse pas vérifier si l'actualité est en ligne : regardez votre fiche Google avant de la refaire.";
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(P)
      .set({ status: "expire", nextAttemptAt: null, lastError: reason, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing"), eq(P.updatedAt, p.updatedAt)))
      .returning({ id: P.id });
    if (!done.length) return;
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "google_post.expire",
      entityType: "google_post",
      entityId: p.id,
      after: { status: "expire", from: "publishing", reason: "unchecked" },
    });
    await alert(
      tx,
      p.organizationId,
      p.establishmentId,
      "Actualité Google à vérifier sur votre fiche",
      reason,
      `/reputation/actualites/${p.id}`,
    );
  });
}

/** Publication interrompue (processus arrêté pendant l'envoi) : retrouvée chez Google (même texte, créée après la réservation) ou nouvel essai. Jamais de doublon. */
async function reconcile(
  p: DuePost,
  token: string,
  loc: string,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<"reconciled" | "failed" | null> {
  let found;
  try {
    const list = await listLocalPosts(token, loc, f);
    const since = p.updatedAt.getTime() - 5 * 60_000;
    found =
      list.find(
        (x) => x.name && sameText(x.summary, p.summary) && (!x.createTime || x.createTime.getTime() >= since),
      ) ?? null;
  } catch (e) {
    console.error("[actualités Google] rapprochement", p.id, safeError(e));
    await giveUpUnverified(p, now, dbx);
    return null; // relu à la passe suivante, jamais renvoyé sans vérification
  }
  const final = p.attempts >= MAX_ATTEMPTS;
  await dbx.transaction(async (tx) => {
    const set = found
      ? {
          status: "publie",
          googleName: found.name,
          googleState: found.state,
          searchUrl: found.searchUrl,
          publishedAt: found.createTime ?? now,
          lastError: null,
          nextAttemptAt: null,
        }
      : {
          status: "echec",
          lastError: `Publication interrompue et introuvable chez Google${final ? "." : " : nouvel essai."}`,
          // Premier essai repris tout de suite ; ensuite, délai croissant comme les autres échecs.
          nextAttemptAt: final ? null : p.attempts <= 1 ? now : retryAt(now, p.attempts),
        };
    const done = await tx
      .update(P)
      .set({ ...set, updatedAt: now })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing")))
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "google_post.reconcile",
      entityType: "google_post",
      entityId: p.id,
      after: { found: !!found, googleName: found?.name ?? null },
    });
    // Avec le statut (C16-225) : une alerte perdue après un dernier essai n'était jamais refaite.
    if (done.length && !found && final)
      await alert(
        tx,
        p.organizationId,
        p.establishmentId,
        "Échec de publication d'une actualité Google",
        "Google n'a pas répondu et l'actualité n'est pas en ligne.",
        `/reputation/actualites/${p.id}`,
      );
  });
  return found ? "reconciled" : "failed";
}

async function pauseAutopublish(dbx: DB, st: Settings, reason: string, now: Date) {
  await dbx.transaction(async (tx) => {
    await tx.update(S).set({ pausedReason: reason, updatedAt: now }).where(eq(S.establishmentId, st.establishmentId));
    await tx
      .update(P)
      .set({ status: "brouillon", nextAttemptAt: null, lastError: reason, updatedAt: now })
      .where(
        and(eq(P.establishmentId, st.establishmentId), inArray(P.status, ["planifie", "echec"]), isNull(P.approvedBy)),
      );
    await writeAudit(tx, {
      organizationId: st.organizationId,
      userId: null,
      action: "google_post.autopublish_paused",
      entityType: "establishment",
      entityId: st.establishmentId,
      after: { reason },
    });
    await alert(
      tx,
      st.organizationId,
      st.establishmentId,
      "Publication automatique des actualités Google en pause",
      reason,
      "/reputation/actualites/reglages",
    );
  });
}

/** Qui publie : la personne qui a validé, sinon celle qui a activé la publication automatique (droits relus). null : rien ne part. */
async function auteurDeLEnvoi(p: DuePost, st: Settings | null, now: Date, dbx: DB): Promise<AccessContext | null> {
  if (p.approvedBy) {
    const actor = await activeCtx(p.approvedBy, p.organizationId, p.establishmentId, dbx);
    if (!actor) {
      await dbx.transaction(async (tx) => {
        const r = await tx
          .update(P)
          .set({
            status: "brouillon",
            approvedBy: null,
            approvedAt: null,
            nextAttemptAt: null,
            lastError:
              "La personne qui a validé n'a plus les droits sur les avis de cet établissement : à valider de nouveau.",
            updatedAt: now,
          })
          .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])))
          .returning({ id: P.id });
        if (r.length) {
          await writeAudit(tx, {
            organizationId: p.organizationId,
            userId: null,
            action: "google_post.unapproved",
            entityType: "google_post",
            entityId: p.id,
            after: { reason: "rights" },
          });
          await alert(
            tx,
            p.organizationId,
            p.establishmentId,
            "Actualité Google à valider de nouveau",
            `La personne qui l'avait validée n'a plus accès aux avis de cet établissement : rien n'est parti. Validez-la dans les ${MAX_LATE_HOURS} heures, sinon elle expire.`,
            `/reputation/actualites/${p.id}`,
          );
        }
      });
      return null;
    }
    return actor;
  }
  if (st?.enabled && st.autopublish && !st.pausedReason) {
    // Publication sans validation seulement tant que la préparation automatique ET la publication automatique sont actives.
    const actor = await activeCtx(st.enabledBy, p.organizationId, p.establishmentId, dbx);
    if (!actor) {
      await pauseAutopublish(
        dbx,
        st,
        "La personne qui a activé la publication automatique des actualités n'a plus les droits sur les avis de cet établissement : réactivez-la.",
        now,
      );
      return null;
    }
    return actor;
  }
  await dbx
    .update(P)
    .set({
      status: "brouillon",
      nextAttemptAt: null,
      lastError: "Publication automatique désactivée : à valider.",
      updatedAt: now,
    })
    .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"])));
  return null;
}

/** Relue par personne : une fermeture ajoutée ou retirée, une photo retirée depuis la préparation (C04-211, C04-216). */
async function retenueCarPerimee(p: DuePost, now: Date, dbx: DB): Promise<boolean> {
  if (p.approvedBy || !(p.sourceKey || p.photoMediaId)) return false;
  const facts = p.facts as { day?: string; until?: string | null; excerpt?: string; rating?: number } | null;
  const changed = await noLongerTrue(
    {
      organizationId: p.organizationId,
      establishmentId: p.establishmentId,
      source: p.source,
      sourceKey: p.sourceKey,
      mediaIds: p.photoMediaId ? [p.photoMediaId] : [],
      day: parisDay(now),
      announced: { day: facts?.day ?? "", until: facts?.until },
      review: { stars: facts?.rating ?? null, quote: facts?.excerpt ?? null },
      written: { text: p.summary, at: p.createdAt },
    },
    dbx,
  );
  // Fête ou avis dont l'équipe a parlé elle-même depuis la préparation (C04-369).
  const told =
    !changed && (p.source === "saison" || p.source === "avis")
      ? (await newsByHand(p.organizationId, p.establishmentId, now, dbx)).some((x) =>
          p.source === "saison"
            ? mentionsMoment(x.text, p.sourceKey ?? "")
            : !!facts?.excerpt && quotesReview(x.text, facts.excerpt),
        )
      : false;
  const why = changed ?? (told ? ALREADY_TOLD : null);
  if (!why) return false;
  await dbx.transaction(async (tx) => {
    const r = await tx
      .update(P)
      .set({ status: "brouillon", nextAttemptAt: null, lastError: why, updatedAt: now })
      .where(and(eq(P.id, p.id), inArray(P.status, ["planifie", "echec"]), isNull(P.approvedBy)))
      .returning({ id: P.id });
    if (!r.length) return;
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "google_post.unapproved",
      entityType: "google_post",
      entityId: p.id,
      after: { reason: told ? "told" : (HELD_FOR[why] ?? "calendar") },
    });
    await alert(
      tx,
      p.organizationId,
      p.establishmentId,
      "Actualité Google retenue",
      `${why} Rien n'est parti.`,
      `/reputation/actualites/${p.id}`,
    );
  });
  return true;
}

/** Réservation atomique, arrêt d'urgence relu dans la même transaction. */
const reserver = (p: DuePost, now: Date, dbx: DB) =>
  dbx.transaction(async (tx) => {
    const [as] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, p.organizationId));
    if (as?.paused) return "stop" as const;
    const [c] = await tx
      .update(P)
      .set({ status: "publishing", attempts: sql`${P.attempts} + 1`, updatedAt: now })
      .where(
        and(
          eq(P.id, p.id),
          inArray(P.status, ["planifie", "echec"]),
          lte(P.nextAttemptAt, now),
          lt(P.attempts, MAX_ATTEMPTS),
        ),
      )
      .returning();
    return c ?? null;
  });

/** Essai en cours : l'actualité réservée, qui publie, et le nombre d'essais avec celui-ci. */
type Essai = { p: DuePost; claimed: DuePost; actor: AccessContext; now: Date; dbx: DB };
type Issue = "published" | "failed" | "waiting" | "blocked" | "stop" | null;

/**
 * Fin de l'essai, seulement si l'actualité est toujours « en cours de publication » : annulée entre-temps (fiche changée, compte
 * déconnecté), elle le reste et n'est jamais relancée. Exception : une actualité réellement créée chez Google est enregistrée
 * « publiée » (avec son nom Google) pour pouvoir être retirée. Renvoie false si l'actualité avait été annulée.
 */
async function finir(
  { p, claimed, actor, dbx }: Essai,
  status: GooglePostStatus,
  extra: Partial<typeof P.$inferInsert>,
  /** Alerte écrite avec le statut (C16-225) : l'une ne part pas sans l'autre. */
  tell?: { title: string; body: string },
) {
  const { attempts } = claimed;
  return dbx.transaction(async (tx) => {
    const from: GooglePostStatus[] = status === "publie" ? ["publishing", "annule"] : ["publishing"];
    const done = await tx
      .update(P)
      .set({ status, updatedAt: new Date(), ...extra })
      .where(and(eq(P.id, p.id), inArray(P.status, from)))
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: actor.userId,
      action: "google_post.publish",
      entityType: "google_post",
      entityId: p.id,
      after: done.length
        ? {
            status,
            attempts,
            error: extra.lastError ?? null,
            googleName: extra.googleName ?? null,
            blockedWords: extra.blockedWords ?? null,
            // Texte de cet essai : Google l'a peut-être mis en ligne (voir `dejaEnLigne`).
            ...(status === "echec" ? { summary: claimed.summary } : {}),
          }
        : { status: "annule", attempts, cancelledDuringSend: true, error: extra.lastError ?? null },
    });
    if (done.length && tell)
      await alert(tx, p.organizationId, p.establishmentId, tell.title, tell.body, `/reputation/actualites/${p.id}`);
    return done.length > 0;
  });
}

/** Mots interdits et règles revérifiés avec les réglages du moment. undefined : rien ne s'y oppose. */
async function bloquee(essai: Essai): Promise<Issue | undefined> {
  const { p, claimed, actor, dbx } = essai;
  const attempts = claimed.attempts;
  const bad = findForbiddenWords(
    [claimed.summary, claimed.eventTitle, claimed.offerTerms].filter(Boolean).join("\n"),
    await forbiddenFor(actor, p.establishmentId, dbx),
  );
  const problems = postProblems(claimed);
  if (bad.length || problems.length) {
    if (
      !(await finir(
        essai,
        "bloque",
        {
          attempts: attempts - 1,
          blockedWords: bad.length ? bad : null,
          lastError: bad.length ? "Mot interdit dans l'actualité : rien n'a été publié." : problems.join(" "),
          nextAttemptAt: null,
        },
        {
          title: "Actualité Google bloquée",
          body: bad.length ? `Mot interdit (« ${bad.join(" », « ")} ») : rien n'a été publié.` : problems.join(" "),
        },
      ))
    )
      return null;
    return "blocked";
  }
  return undefined;
}

/** Envoi refusé par Google ou sans réponse : attendre, vérifier, réessayer ou abandonner. */
async function envoiRate(essai: Essai, e: unknown): Promise<Issue> {
  const { p, claimed, now, dbx } = essai;
  const attempts = claimed.attempts;
  if (e instanceof GoogleError && e.code === "no_access" && e.detail === "quota") {
    // Accès API non accordé (quota 0) : en attente, sans consommer d'essai (borné par MAX_LATE_HOURS, voir expireGoogleDrafts).
    if (
      !(await finir(essai, "planifie", {
        attempts: attempts - 1,
        lastError: AWAITING_API,
        nextAttemptAt: new Date(now.getTime() + 6 * 3_600_000),
      }))
    )
      return null;
    return "waiting";
  }
  // Fiche suspendue ou introuvable pour le moment : comme les réponses aux avis, l'actualité attend, dans la même limite.
  if (e instanceof GoogleError && e.status === 404) {
    if (
      !(await finir(essai, "planifie", {
        attempts: attempts - 1,
        lastError: `En attente : ${safeError(e)}`,
        nextAttemptAt: new Date(now.getTime() + 6 * 3_600_000),
      }))
    )
      return null;
    return "waiting";
  }
  // Pas de réponse de Google (délai dépassé, coupure, panne) : l'actualité est peut-être créée. Elle reste « en cours »
  // et `reconcile` la cherche chez Google avant tout nouvel essai, pour ne jamais la publier deux fois.
  if (e instanceof GoogleError && e.retryable && (e.status === null || [500, 502, 504].includes(e.status))) {
    await dbx
      .update(P)
      .set({
        lastError: "Google n'a pas répondu : ALTAIR vérifie si l'actualité est en ligne avant de réessayer.",
        updatedAt: now,
      })
      .where(and(eq(P.id, p.id), eq(P.status, "publishing")));
    return "waiting";
  }
  // Droits insuffisants sur la fiche (403) ou autre erreur définitive : échec, alerte, jamais d'attente sans fin.
  const retry = e instanceof GoogleError ? e.retryable : true;
  const final = !retry || attempts >= MAX_ATTEMPTS;
  if (
    !(await finir(
      essai,
      "echec",
      { lastError: safeError(e), nextAttemptAt: final ? null : retryAt(now, attempts) },
      final ? { title: "Échec de publication d'une actualité Google", body: safeError(e) } : undefined,
    ))
  )
    return null;
  return "failed";
}

/**
 * Essai précédent déjà en ligne : Google a pu créer l'actualité tout en répondant « indisponible » (503), et la renvoyer la
 * mettait deux fois sur la fiche (C21-265). Cherchée avant tout nouvel essai, y compris demandé par une personne.
 */
async function dejaEnLigne({ claimed, dbx }: Essai, token: string, loc: string, f?: GoogleFetcher) {
  const J = schema.auditLog;
  const avant = await dbx
    .select({ after: J.after })
    .from(J)
    .where(
      and(
        eq(J.organizationId, claimed.organizationId),
        eq(J.entityType, "google_post"),
        eq(J.entityId, claimed.id),
        eq(J.action, "google_post.publish"),
      ),
    );
  if (!avant.length) return null;
  // Texte réécrit depuis la panne : c'est l'ancien qui est peut-être en ligne (C21-268).
  const textes = [
    claimed.summary,
    ...avant
      .map((a) => (a.after as { summary?: unknown } | null)?.summary)
      .filter((t): t is string => typeof t === "string"),
  ];
  const since = claimed.createdAt.getTime() - 5 * 60_000;
  const memes = (await listLocalPosts(token, loc, f)).filter(
    (x) => x.name && textes.some((t) => sameText(x.summary, t)) && (!x.createTime || x.createTime.getTime() >= since),
  );
  if (!memes.length) return null;
  // Une autre actualité d'ALTAIR au même texte n'est pas celle-ci.
  const connues = await dbx
    .select({ name: P.googleName })
    .from(P)
    .where(
      and(
        eq(P.organizationId, claimed.organizationId),
        inArray(
          P.googleName,
          memes.map((x) => x.name!),
        ),
      ),
    );
  return memes.find((x) => !connues.some((k) => k.name === x.name)) ?? null;
}

/** Un essai de publication. Renvoie le compteur à incrémenter, null (rien fait) ou "stop" (arrêt d'urgence). */
async function publishOne(
  p: DuePost,
  st: Settings | null,
  token: string,
  loc: string,
  appUrl: string | null,
  now: Date,
  dbx: DB,
  f?: GoogleFetcher,
): Promise<Issue> {
  const actor = await auteurDeLEnvoi(p, st, now, dbx);
  if (!actor || (await retenueCarPerimee(p, now, dbx))) return null;
  const claimed = await reserver(p, now, dbx);
  if (claimed === "stop") return "stop";
  if (!claimed) return null;
  const essai: Essai = { p, claimed, actor, now, dbx };
  const refus = await bloquee(essai);
  if (refus !== undefined) return refus;
  const imageUrl = appUrl && claimed.image ? `${appUrl}/api/google-posts/image/${claimed.publicToken}` : null;
  const ctaUrl = await liveBookingLink(claimed.ctaUrl, p.organizationId, p.establishmentId, dbx);
  let sent: Awaited<ReturnType<typeof createLocalPost>>;
  try {
    const trouvee = await dejaEnLigne(essai, token, loc, f);
    if (trouvee) {
      if (!sameText(trouvee.summary, claimed.summary))
        await updateLocalPostText(token, trouvee.name!, claimed.summary, f);
      await finir(essai, "publie", {
        googleName: trouvee.name,
        googleState: trouvee.state,
        searchUrl: trouvee.searchUrl,
        publishedAt: trouvee.createTime ?? now,
        lastError: null,
        nextAttemptAt: null,
      });
      return "published";
    }
    sent = await createLocalPost(
      token,
      loc,
      inputOf(
        { ...claimed, ctaUrl },
        imageUrl,
        // Langue du texte lui-même : écrit à la main en français, il partait annoncé en anglais selon les réglages.
        claimed.generator === "modele" ? "fr" : (reviewLanguage(claimed.summary) ?? st?.language ?? "fr"),
      ),
      f,
    );
  } catch (e) {
    return envoiRate(essai, e);
  }
  // Hors du `try` : en ligne chez Google, une panne d'enregistrement ici ne doit jamais programmer un second envoi.
  // L'actualité reste « en cours » et `reconcile` la retrouve.
  await finir(essai, "publie", {
    ctaUrl,
    googleName: sent.name,
    googleState: sent.state,
    searchUrl: sent.searchUrl,
    publishedAt: now,
    lastError: null,
    nextAttemptAt: null,
  });
  return "published";
}

/** Passe complète du planificateur : brouillons expirés, préparation, publication. */
export async function runGooglePosts(
  now = new Date(),
  appUrl: string | null = null,
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  // Son échec est signalé à la fin : il n'empêche ni la préparation ni la publication des autres restaurants (C12-048).
  const retard = chacun("actualités Google en retard");
  const clock = passClock(now);
  const expired = await expireGoogleDrafts(now, dbx, retard);
  const generated = await generateGooglePostDrafts(now, dbx);
  const pub = await publishDueGooglePosts(clock(), appUrl, dbx, f);
  retard.conclure();
  return { expired, generated, ...pub };
}
