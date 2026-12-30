import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { chacun } from "@/lib/ops/chacun";
import { and, eq, inArray, lt, isNull, isNotNull, gte, sql, ne, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { encryptionAvailable, open } from "@/lib/auth/secret-box";
import { toDecimal } from "@/lib/finance";
import { suggestGooglePost, AiProviderError } from "@/lib/ai/provider";
import { type LocalPostAction, type LocalPostTopic } from "@/lib/google/business";
import { parisHourOf } from "@/lib/google/publishing";
import {
  type PostFacts,
  photoSubject,
  preparedTurn,
  quoteKey,
  type EstablishmentInfo,
  templateDraft,
  nextTemplateTurn,
  factLines,
  CTA_LABELS,
  parseAiSuggestion,
  postProblems,
  pickSource,
  type GooglePostStatus,
  isHttpsUrl,
  type GooglePostSource,
} from "@/lib/google-posts/rules";
import { findForbiddenWords } from "@/lib/reputation/rules";
import { parisDay, parisInstant, addDaysIso, isHHMM } from "@/lib/social/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import { automationState } from "@/lib/services/steering/automation-state";
import { aiConnection, type AiBudgetConfig, aiMonthSpend } from "@/lib/services/steering/ai-budget";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { mentionsAlcohol, ALCOHOL_HOLD } from "@/lib/marketing/alcohol";
import { versionActualite } from "@/lib/marketing/version-vue";
import { tellsPhoto, toldByHand } from "@/lib/social/deja-dit";
import { newsByHand } from "@/lib/services/marketing/deja-annonce";
import {
  estInfo,
  gatherCommonFacts,
  menuDrinks,
  namesAnotherPlace,
  noVisitOn,
} from "@/lib/services/marketing/post-facts";
import {
  getPostRow,
  GooglePostError,
  settingsRow,
  forbiddenFor,
  P,
  type Settings,
  MAX_LATE_HOURS,
  alert,
  S,
  PREPARER_GONE,
  liveBookingLink,
  V,
  newToken,
  M,
  dayTaken,
  liveSlot,
  slotsToPrepare,
} from "@/lib/services/marketing/google-posts-commun";
import { PHOTO_LIBRARY_MAX } from "@/lib/social/photo-order";
import { photoQueue, photoImage, renderImage, photoUsable } from "@/lib/services/marketing/google-posts-visuels";

/** Nouvelle proposition (IA, sinon modèle) pour un brouillon préparé par ALTAIR. */
export async function regenerateSuggestion(
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  /** Empreinte de l'actualité affichée : le texte qu'un collègue vient d'écrire n'est pas effacé sans être lu. */
  vue = "",
) {
  assertPermission(ctx, "reviews.manage");
  const p = await getPostRow(ctx, id, dbx);
  if (!["brouillon", "bloque"].includes(p.status)) throw new GooglePostError("Seul un brouillon peut être régénéré.");
  if (vue && vue !== versionActualite(p))
    throw new GooglePostError(
      "Cette actualité a changé entre-temps : rechargez la page avant de demander un autre texte.",
      { code: "conflit" },
    );
  const facts = p.facts as PostFacts | null;
  if (!facts || p.source === "manuel")
    throw new GooglePostError("Actualité saisie à la main : aucun fait à partir duquel proposer un autre texte.");
  const info = await estInfo(ctx.organizationId, p.establishmentId, now, dbx);
  const st = await settingsRow(ctx.organizationId, p.establishmentId, dbx);
  const words = await forbiddenFor(ctx, p.establishmentId, dbx);
  const shown = { ...info, publishDay: parisDay(p.scheduledFor) };
  const turn = nextTemplateTurn(facts, shown, p.summary);
  const d = await suggest(ctx.organizationId, facts, shown, st, words, [p.summary], now, dbx, turn);
  const bad = findForbiddenWords(d.summary, words);
  // Même règle qu'à la préparation (C04-217) : le nouveau texte peut parler d'alcool, ou la photo en montrer.
  const drinks = await menuDrinks(ctx.organizationId, dbx);
  const alcohol =
    mentionsAlcohol(d.summary, drinks) || (facts.source === "photo" && mentionsAlcohol(facts.title ?? null, drinks));
  await dbx.transaction(async (tx) => {
    const [change] = await tx
      .update(P)
      .set({
        summary: d.summary,
        rationale: d.rationale,
        generator: d.generator,
        status: bad.length ? "bloque" : "brouillon",
        blockedWords: bad.length ? bad : null,
        lastError: bad.length ? "Mot interdit dans le texte proposé." : alcohol ? ALCOHOL_HOLD : null,
        ...(alcohol && p.ctaType !== "CALL" ? { ctaType: null, ctaUrl: null } : {}),
        aiCostUsd: d.cost
          ? toDecimal(p.aiCostUsd ?? "0")
              .add(d.cost)
              .toFixed(6)
          : p.aiCostUsd,
        updatedAt: now,
      })
      .where(
        and(
          eq(P.id, p.id),
          eq(P.organizationId, ctx.organizationId),
          inArray(P.status, ["brouillon", "bloque"]),
          eq(P.summary, p.summary),
        ),
      )
      .returning({ id: P.id });
    // Validée, publiée ou réécrite pendant la préparation du nouveau texte (C12-018) : ce qui a été relu ne bouge pas.
    if (!change)
      throw new GooglePostError(
        "Cette actualité a changé entre-temps : rechargez la page avant de demander un autre texte.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google_post.regenerate",
      entityType: "google_post",
      entityId: p.id,
      after: { generator: d.generator, blocked: bad },
    });
  });
  return { generator: d.generator, blocked: bad };
}

/** Contexte d'une personne encore active, avec les droits sur les avis de l'établissement. */
export async function activeCtx(
  userId: string | null,
  organizationId: string,
  establishmentId: string,
  dbx: DB,
): Promise<AccessContext | null> {
  if (!userId) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  if (!ctx || !hasPermission(ctx, "reviews.manage") || !canAccessEstablishment(ctx, establishmentId)) return null;
  return ctx;
}

/** Faits disponibles pour un créneau : ceux partagés avec les autres réseaux, puis une photo jamais encore publiée sur Google. */
async function gatherFacts(
  ctx: AccessContext,
  st: Settings,
  slotDay: string,
  now: Date,
  dbx: DB,
  used: ReadonlySet<string>,
): Promise<PostFacts[]> {
  // Publié ou programmé par l'équipe elle-même : ni la même fête, ni le même avis, ni le même plat juste après (C04-365).
  const byHand = await newsByHand(st.organizationId, st.establishmentId, now, dbx);
  const told = byHand.map((p) => p.text);
  const lately = byHand
    .filter((p) => addDaysIso(p.day, 14) > slotDay && addDaysIso(slotDay, 14) > p.day)
    .map((p) => p.text);
  const out = (await gatherCommonFacts(ctx, st, slotDay, now, dbx, used)).filter((f) => !toldByHand(told, f));
  const org = st.organizationId,
    est = st.establishmentId;
  // Une photo invite à venir : pas un jour de fermeture (C04-211).
  if (st.srcPhotos && !(await noVisitOn(org, est, slotDay, dbx))) {
    // Une photo jamais encore publiée sur Google : son vrai titre devient le sujet ; sans vrai titre (nom de fichier), texte général.
    const elsewhere = await namesAnotherPlace(org, est, dbx);
    // Tri puis limite : 200 photos d'un autre restaurant en tête de file ne cachent plus les nôtres (C21-288).
    const queue = (await wholePhotos(org, est, dbx, true)).filter((x) => !elsewhere(x.title)).slice(0, 200);
    const again = (ph: { title: string | null }) => tellsPhoto(lately, photoSubject(ph.title));
    for (const ph of [...queue.filter((x) => !again(x)), ...queue.filter(again)]) {
      // Proposition écartée par une personne : la photo suivante est proposée.
      if (used.has(`photo|${ph.id}`)) continue;
      // Photo illisible ou trop petite pour Google : ignorée.
      if (await photoImage(org, ph.id, dbx)) {
        out.push({ source: "photo", key: ph.id, title: photoSubject(ph.title), mediaId: ph.id });
        break;
      }
    }
  }
  return out;
}

/** File des photos sans les fichiers incomplets : nombreux en tête, ils cachaient toutes les bonnes (C04-470). */
async function wholePhotos(org: string, est: string, dbx: DB, unusedOnly: boolean) {
  const all = await photoQueue(org, est, dbx, { unusedOnly, limit: PHOTO_LIBRARY_MAX });
  const cut = await photosCoupees(
    org,
    all.map((x) => x.id),
    dbx,
  );
  return all.filter((x) => !cut.has(x.id));
}

interface Suggestion {
  summary: string;
  rationale: string;
  generator: "ia" | "modele";
  cost: string | null;
}

/** Texte proposé : IA si une clé est active et le plafond mensuel non atteint, sinon (ou en cas d'erreur ou de sortie invalide) modèle. */
async function suggest(
  organizationId: string,
  facts: PostFacts,
  info: EstablishmentInfo,
  st: Settings | null,
  forbidden: string[],
  recent: string[],
  now: Date,
  dbx: DB,
  turn = 0,
): Promise<Suggestion> {
  const tpl = templateDraft(facts, info, turn);
  const fallback = (why: string, cost: string | null = null): Suggestion => ({
    summary: tpl.summary,
    rationale: `${tpl.rationale} ${why}`.trim(),
    generator: "modele",
    cost,
  });
  const c = await aiConnection(organizationId, dbx);
  if (!c?.secretEnc || c.status !== "connected" || !encryptionAvailable())
    return fallback("(Modèle ALTAIR : aucune clé d'IA active.)");
  const capUsd = toDecimal(((c.publicConfig ?? {}) as Partial<AiBudgetConfig>).monthlyCapUsd ?? "20");
  if (toDecimal(await aiMonthSpend(organizationId, now, dbx)).gte(capUsd))
    return fallback("(Modèle ALTAIR : plafond mensuel de l'IA atteint.)");
  const ctaType = st?.defaultCtaType as LocalPostAction | null | undefined;
  try {
    const r = await suggestGooglePost(open(c.secretEnc), {
      establishment: info.name,
      city: info.city,
      source: facts.source,
      facts: factLines(facts, info),
      language: st?.language ?? "fr",
      ctaLabel: ctaType ? CTA_LABELS[ctaType] : null,
      forbiddenWords: forbidden,
      recentSummaries: recent,
    });
    const p = parseAiSuggestion(r.suggestion);
    if (!p || postProblems({ topicType: tpl.topicType, summary: p.summary }).length)
      return fallback("(Modèle ALTAIR : proposition de l'IA inutilisable.)", r.costUsd);
    return { summary: p.summary, rationale: p.rationale, generator: "ia", cost: r.costUsd };
  } catch (e) {
    if (!(e instanceof AiProviderError)) console.error("[actualités Google] IA", e);
    return fallback("(Modèle ALTAIR : service d'IA indisponible.)");
  }
}

/**
 * Faits datés d'une actualité dont le jour est passé (menu du jour, fermeture, moment de l'année), événement ou offre fini :
 * à son heure de fin quand elle est écrite. « Brunch jusqu'à 14 h » partait encore à 18 h le jour même (C21-240).
 */
export function outdatedFacts(
  p: { facts: unknown; eventEndDate: string | null; eventEndTime?: string | null; topicType: string },
  at: Date,
): boolean {
  const today = parisDay(at);
  const f = p.facts as PostFacts | null;
  if (f?.source === "menu_du_jour" || f?.source === "horaires") {
    if (((f.source === "horaires" && f.until) || f.day) < today) return true;
  }
  if (f?.source === "saison" && f.moment?.day && f.moment.day < today) return true;
  if ((p.topicType !== "EVENT" && p.topicType !== "OFFER") || !p.eventEndDate) return false;
  if (p.eventEndDate !== today || !p.eventEndTime || !isHHMM(p.eventEndTime)) return p.eventEndDate < today;
  return parisInstant(p.eventEndDate, p.eventEndTime) <= at;
}

/**
 * Jamais de publication périmée. Brouillons dont le créneau est passé sans validation : « expirée ». Une actualité rendue à
 * une personne avec une raison (mot interdit à l'envoi, validation à refaire) garde MAX_LATE_HOURS pour être corrigée : elle
 * expirait au passage suivant, juste après l'alerte qui demandait de la corriger (C04-081). Planifiées ou en
 * échec (y compris en attente d'accès Google) dont le créneau est dépassé de plus de MAX_LATE_HOURS, ou dont le jour des faits est
 * passé : « expirée » aussi, avec une alerte (rien n'est publié en retard le jour où l'accès revient).
 */
export async function expireGoogleDrafts(
  now = new Date(),
  dbx: DB = defaultDb,
  suite?: ReturnType<typeof chacun>,
): Promise<number> {
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      status: P.status,
      lastError: P.lastError,
      nextAttemptAt: P.nextAttemptAt,
      scheduledFor: P.scheduledFor,
      facts: P.facts,
      eventEndDate: P.eventEndDate,
      eventEndTime: P.eventEndTime,
      topicType: P.topicType,
    })
    .from(P)
    // Accès arrêté : l'expiration et son alerte attendent la réouverture (C16-168).
    .where(
      and(
        inArray(P.status, ["planifie", "echec", "brouillon", "bloque"]),
        lt(P.scheduledFor, now),
        moduleOuvert(P.organizationId, "marketing"),
      ),
    );
  const byEst = new Map<
    string,
    { id: string; organizationId: string; from: string; told: boolean; motif: string; reason: string }[]
  >();
  for (const p of rows) {
    const tooLate = now.getTime() - p.scheduledFor.getTime() > MAX_LATE_HOURS * 3_600_000;
    const unread = p.status === "brouillon" && p.lastError === null;
    if (!unread && !tooLate && !outdatedFacts(p, now)) continue;
    const list = byEst.get(p.establishmentId) ?? [];
    list.push({
      id: p.id,
      organizationId: p.organizationId,
      from: p.status,
      // Échec définitif : l'alerte est partie à ce moment-là.
      told: p.status === "brouillon" || p.status === "bloque" || (p.status === "echec" && !p.nextAttemptAt),
      motif: unread ? "unvalidated" : tooLate ? "late" : "outdated",
      reason: unread
        ? "Créneau passé sans validation."
        : p.status === "echec" && !p.nextAttemptAt && p.lastError
          ? p.lastError // refusée par Google, droits retirés… : la vraie cause reste lisible
          : tooLate
            ? `Non publiée dans les ${MAX_LATE_HOURS} h suivant son créneau : expirée pour ne pas publier un contenu périmé.`
            : "Le jour ou l'heure de cette actualité est passé : expirée pour ne pas publier un contenu périmé.",
    });
    byEst.set(p.establishmentId, list);
  }
  // Un établissement à la fois, avec son journal et son alerte (C12-048) : si l'un des trois échoue, rien n'est écrit et la
  // passe suivante recommence ; les autres établissements continuent.
  const passe = suite ?? chacun("actualités Google en retard");
  let expired = 0;
  for (const [establishmentId, list] of byEst)
    await passe.essayer(`établissement ${establishmentId}`, async () => {
      const done = await dbx.transaction(async (tx) => {
        const { organizationId } = list[0]!;
        let n = 0,
          toTell = 0;
        for (const p of list) {
          const [u] = await tx
            .update(P)
            .set({ status: "expire", nextAttemptAt: null, lastError: p.reason, updatedAt: now })
            .where(
              and(
                eq(P.id, p.id),
                eq(P.status, p.from),
                lt(P.scheduledFor, now),
                p.motif === "unvalidated" ? isNull(P.lastError) : undefined,
              ),
            )
            .returning({ id: P.id });
          if (!u) continue;
          n++;
          await writeAudit(tx, {
            organizationId,
            userId: null,
            action: "google_post.expire",
            entityType: "google_post",
            entityId: p.id,
            after: { status: "expire", from: p.from, reason: p.motif },
          });
          // Équipe déjà prévenue (à valider, bloquée, échec définitif) : pas de seconde alerte.
          if (!p.told) toTell++;
        }
        if (toTell)
          await alert(
            tx,
            organizationId,
            establishmentId,
            `${toTell} actualité${toTell > 1 ? "s" : ""} Google non publiée${toTell > 1 ? "s" : ""} à temps`,
            `Google n'a pas pu ${toTell > 1 ? "les recevoir à leur heure" : "la recevoir à son heure"} (accès en attente ou erreur) : ${toTell > 1 ? "elles ont" : "elle a"} expiré pour ne pas publier un contenu périmé.`,
            "/reputation/actualites#non-publiees",
          );
        return n;
      });
      expired += done;
    });
  if (!suite) passe.conclure();
  return expired;
}

/** Préparation tombée en panne : heure du prochain essai, sinon l'IA est rappelée (et payée) à chaque passage du planificateur. */
const retryAfter = new Map<string, { at: number; e: unknown }>();
/** Toujours en panne : redit à chaque passe, sinon la supervision croirait le problème réglé avant le nouvel essai. */
function attendNouvelEssai(attempt: string, est: string, now: Date, passe: ReturnType<typeof chacun>): boolean {
  const panne = retryAfter.get(attempt);
  if (!panne || now.getTime() >= panne.at) return false;
  passe.rater(`préparation, établissement ${est}, nouvel essai plus tard`, panne.e);
  return true;
}
const RETRY_MS = 3_600_000;

type PostSettings = typeof S.$inferSelect;

/** Personne qui a enregistré les réglages partie, ou sans droits : rien ne se prépare, et l'équipe est prévenue une fois. */
async function rightsLost(st: PostSettings, now: Date, dbx: DB) {
  await dbx.update(S).set({ lastGeneratedAt: now }).where(eq(S.establishmentId, st.establishmentId));
  // Prévenir une fois par enregistrement des réglages : la préparation s'arrêtait sans un mot (C04-082).
  const L = schema.auditLog;
  const [told] = await dbx
    .select({ id: L.id })
    .from(L)
    .where(
      and(
        eq(L.organizationId, st.organizationId),
        eq(L.action, "google_post.generate_skipped"),
        eq(L.entityId, st.establishmentId),
        gte(L.createdAt, st.updatedAt),
      ),
    )
    .limit(1);
  if (!told)
    await alert(
      dbx,
      st.organizationId,
      st.establishmentId,
      "Actualités Google : plus rien ne se prépare",
      PREPARER_GONE,
      "/reputation/actualites/reglages",
    );
  await writeAudit(dbx, {
    organizationId: st.organizationId,
    userId: null,
    action: "google_post.generate_skipped",
    entityType: "establishment",
    entityId: st.establishmentId,
    after: { reason: "rights" },
  });
}

/** Image d'une actualité : le visuel du Studio, sinon une photo de la photothèque. */
async function imageFor(
  st: PostSettings,
  facts: NonNullable<ReturnType<typeof pickSource>>,
  visualId: string | null,
  drinks: Awaited<ReturnType<typeof menuDrinks>>,
  dbx: DB,
) {
  let image: Buffer | null = null,
    imageMime: string | null = null,
    photoMediaId: string | null = null;
  if (visualId) {
    const [v] = await dbx
      .select({ template: V.template, format: V.format, content: V.content, photo: V.photo })
      .from(V)
      .where(eq(V.id, visualId));
    image = v ? await renderImage(st.organizationId, st.establishmentId, v, dbx) : null;
    if (image) imageMime = "image/png";
  }
  // Sans visuel du Studio : une photo de la photothèque (celle de l'actualité « photo », sinon la prochaine de la rotation).
  if (!image && st.srcPhotos) {
    const elsewhere = await namesAnotherPlace(st.organizationId, st.establishmentId, dbx);
    const queue =
      facts.source === "photo"
        ? [{ id: facts.mediaId }]
        : (await wholePhotos(st.organizationId, st.establishmentId, dbx, false))
            .filter((ph) => !mentionsAlcohol(ph.title, drinks) && !elsewhere(ph.title))
            .slice(0, 60);
    for (const ph of queue) {
      // Trop petite ou illisible : passée. Elles restent en tête de file, d'où la lecture au-delà des cinq premières.
      if (!(await photoUsable(st.organizationId, ph.id, dbx))) continue;
      const got = await photoImage(st.organizationId, ph.id, dbx);
      if (got) {
        image = got.data;
        imageMime = got.mime;
        photoMediaId = ph.id;
        break;
      }
    }
  }
  return { image, imageMime, photoMediaId };
}

/**
 * Une passe de préparation : une fois par jour et par établissement (6 h – 22 h, Paris), pour chaque créneau à moins de
 * `lead_hours` encore libre, choisit une source (rotation) et prépare le texte (IA ou modèle). Organisations de démonstration ou
 * suspendues exclues ; arrêt d'urgence : rien. Les droits de la personne qui a enregistré les réglages sont relus.
 */
export async function generateGooglePostDrafts(
  now = new Date(),
  dbx: DB = defaultDb,
  suite?: ReturnType<typeof chacun>,
): Promise<number> {
  const passe = suite ?? chacun("actualités Google");
  const h = parisHourOf(now);
  if (h < 6 || h >= 22) return 0;
  const O = schema.organizations;
  const list = await dbx
    .select({ s: S })
    .from(S)
    .innerJoin(O, eq(O.id, S.organizationId))
    .where(
      and(
        eq(S.enabled, true),
        eq(O.isDemo, false),
        moduleOuvert(S.organizationId, "marketing"),
        isNotNull(S.updatedBy),
      ),
    );
  const today = parisDay(now);
  let created = 0;
  for (const { s: st } of list) {
    if (st.lastGeneratedAt && parisDay(st.lastGeneratedAt) === today) continue;
    // Réglages enregistrés depuis la panne : nouvel essai tout de suite.
    const attempt = `${st.establishmentId}:${st.updatedAt.getTime()}`;
    if (attendNouvelEssai(attempt, st.establishmentId, now, passe)) continue;
    if ((await automationState(st.organizationId, dbx)).paused) continue;
    const before = created;
    let toApprove = 0;
    try {
      const ctx = await activeCtx(st.updatedBy, st.organizationId, st.establishmentId, dbx);
      if (!ctx) {
        await rightsLost(st, now, dbx);
        continue;
      }
      const autopublish =
        st.autopublish &&
        !st.pausedReason &&
        !!(await activeCtx(st.enabledBy, st.organizationId, st.establishmentId, dbx));
      const slots = slotsToPrepare(st, now);
      if (slots.length) {
        const info = await estInfo(st.organizationId, st.establishmentId, now, dbx);
        const words = await forbiddenFor(ctx, st.establishmentId, dbx);
        const drinks = await menuDrinks(st.organizationId, dbx);
        const defaultCtaUrl = await liveBookingLink(st.defaultCtaUrl, st.organizationId, st.establishmentId, dbx);
        const used = new Set(
          (
            await dbx
              .select({ source: P.source, key: P.sourceKey, excerpt: sql<string | null>`${P.facts}->>'excerpt'` })
              .from(P)
              .where(and(eq(P.establishmentId, st.establishmentId), isNotNull(P.sourceKey), liveSlot))
          ).flatMap((r) => [`${r.source}|${r.key}`, ...(r.excerpt ? [quoteKey(r.excerpt)] : [])]),
        );
        for (const slot of slots) {
          // Une seule actualité par établissement et par jour (Paris) : un brouillon déplacé, une actualité saisie à la main ou une
          // actualité écartée par une personne occupent leur jour, qui n'est pas rempli de nouveau.
          const day = parisDay(slot);
          if (await dayTaken(st.establishmentId, slot, dbx)) continue;
          const candidates = (await gatherFacts(ctx, st, parisDay(slot), now, dbx, used)).filter(
            (f) => !used.has(`${f.source}|${f.key}`),
          );
          const recent = await dbx
            .select({ source: P.source, summary: P.summary })
            .from(P)
            .where(and(eq(P.establishmentId, st.establishmentId), ne(P.status, "annule")))
            .orderBy(desc(P.scheduledFor))
            .limit(5);
          const facts = pickSource(
            candidates,
            recent.map((r) => r.source),
          );
          if (!facts) continue; // aucune donnée réelle pour ce créneau : rien n'est inventé
          const turn = preparedTurn(facts.source, used);
          used.add(`${facts.source}|${facts.key}`);
          if (facts.source === "avis") used.add(quoteKey(facts.excerpt));
          const d = await suggest(
            st.organizationId,
            facts,
            { ...info, publishDay: day },
            st,
            words,
            recent.map((r) => r.summary),
            now,
            dbx,
            turn,
          );
          const bad = findForbiddenWords(d.summary, words);
          // Alcool : une personne relit, et jamais de bouton « Réserver » ou « Commander », que Google refuse (C04-217).
          const alcohol =
            mentionsAlcohol(d.summary, drinks) ||
            (facts.source === "photo" && mentionsAlcohol(facts.title ?? null, drinks));
          const status: GooglePostStatus = bad.length ? "bloque" : autopublish && !alcohol ? "planifie" : "brouillon";
          const ctaType = (
            !alcohol && st.defaultCtaType && (st.defaultCtaType === "CALL" || isHttpsUrl(defaultCtaUrl))
              ? st.defaultCtaType
              : null
          ) as LocalPostAction | null;
          const visualId = facts.source === "menu_du_jour" || facts.source === "evenement" ? facts.visualId : null;
          const { image, imageMime, photoMediaId } = await imageFor(st, facts, visualId, drinks, dbx);
          const id = await dbx.transaction(async (tx) => {
            const [p] = await tx
              .insert(P)
              .values({
                organizationId: st.organizationId,
                establishmentId: st.establishmentId,
                source: facts.source as GooglePostSource,
                sourceKey: facts.key,
                generator: d.generator,
                rationale: d.rationale,
                facts: facts as unknown as Record<string, unknown>,
                topicType: "STANDARD" as LocalPostTopic,
                summary: d.summary,
                ctaType,
                ctaUrl: ctaType && ctaType !== "CALL" ? defaultCtaUrl : null,
                visualId,
                photoMediaId,
                image,
                imageMime,
                publicToken: newToken(),
                scheduledFor: slot,
                status,
                nextAttemptAt: status === "planifie" ? slot : null,
                blockedWords: bad.length ? bad : null,
                lastError: bad.length
                  ? "Mot interdit dans le texte proposé : rien ne sera publié tant qu'il n'est pas corrigé."
                  : alcohol
                    ? ALCOHOL_HOLD
                    : null,
                aiCostUsd: d.cost,
              })
              .onConflictDoNothing()
              .returning({ id: P.id });
            if (!p) return null;
            if (photoMediaId)
              await tx
                .update(M)
                .set({ usedCount: sql`${M.usedCount} + 1`, lastUsedAt: now })
                .where(and(eq(M.id, photoMediaId), eq(M.organizationId, st.organizationId)));
            await writeAudit(tx, {
              organizationId: st.organizationId,
              userId: null,
              action: "google_post.generate",
              entityType: "google_post",
              entityId: p.id,
              after: {
                source: facts.source,
                sourceKey: facts.key,
                generator: d.generator,
                status,
                scheduledFor: slot.toISOString(),
                blockedWords: bad,
                photoMediaId,
              },
            });
            return p.id;
          });
          if (!id) continue;
          created++;
          // Bloquée par un mot interdit : son alerte à elle dit quoi corriger, il n'y a rien à valider en l'état (C04-256).
          if (status !== "planifie" && !bad.length) toApprove++;
          if (bad.length)
            await alert(
              dbx,
              st.organizationId,
              st.establishmentId,
              "Actualité Google bloquée",
              `Mot interdit (« ${bad.join(" », « ")} ») dans le texte proposé : rien ne sera publié tant qu'il n'est pas corrigé.`,
              `/reputation/actualites/${id}`,
            );
        }
      }
      await dbx.update(S).set({ lastGeneratedAt: now }).where(eq(S.establishmentId, st.establishmentId));
      retryAfter.delete(attempt);
    } catch (e) {
      retryAfter.set(attempt, { at: now.getTime() + RETRY_MS, e });
      passe.rater(`préparation, établissement ${st.establishmentId}`, e);
    }
    if (toApprove > 0 && created > before) {
      try {
        const to = (await membersWithAccess(dbx, st.organizationId, st.establishmentId))
          .filter((m) => m.access && hasPermission(m.subject, "reviews.manage"))
          .map((m) => m.id);
        const href = `/reputation/actualites?e=${st.establishmentId}`;
        // Le nouveau message compte tout ce qui attend et remplace le précédent, encore non lu (C16-206).
        await dbx.transaction(async (tx) => {
          const n = await tx.$count(
            P,
            and(
              eq(P.organizationId, st.organizationId),
              eq(P.establishmentId, st.establishmentId),
              eq(P.status, "brouillon"),
            ),
          );
          if (!n) return;
          await settleNotifications(tx, st.organizationId, { kinds: ["google_post_a_valider"], href, userIds: to });
          await notify(tx, st.organizationId, to, {
            kind: "google_post_a_valider",
            establishmentId: st.establishmentId,
            title: `${n} actualité${n > 1 ? "s" : ""} Google à valider`,
            body: `${n > 1 ? "Préparées" : "Préparée"} par ALTAIR : relisez, modifiez si besoin, puis validez ou écartez.`,
            href,
          });
        });
      } catch (e) {
        passe.rater(`alerte, établissement ${st.establishmentId}`, e);
      }
    }
  }
  if (!suite) passe.conclure();
  return created;
}
