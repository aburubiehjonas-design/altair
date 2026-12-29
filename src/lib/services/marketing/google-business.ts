/**
 * Avis Google (v0.132, ADR-142) : avec le compte Google relié par l'unique connexion Google d'ALTAIR (google_account, bouton
 * « Se connecter avec Google » des Comptes à relier), choix de la fiche Google pour chaque établissement, synchronisation périodique
 * des avis (idempotente par identifiant Google) dans la table `reviews` (source google). Une application Google pour tous les
 * restaurants ; chaque organisation relie son propre compte. Les alertes 1 ★ et transmissions 2 ★ (v0.90) s'appliquent aux nouveaux
 * avis ; la publication automatique est programmée ici (review-autopublish). Accès à l'API accordé le 10/12/2026 (K-221).
 * Déconnexion : celle du compte Google (google-account.ts), qui annule les publications, efface la publication automatique et
 * retire les avis lus chez Google dans la même transaction (google-review-cleanup, ADR-073, ADR-142).
 */
import { chacun } from "@/lib/ops/chacun";
import { and, desc, eq, inArray, isNotNull, isNull, like, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  PermissionDeniedError,
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  type AccessContext,
} from "@/lib/auth/permissions";
import { GoogleError, isLocationName, mapReview, type GoogleFetcher, type GoogleLocation } from "@/lib/google/business";
import { locationId } from "@/lib/google/insights";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import { automationState } from "@/lib/services/steering/automation-state";
import { applyReviewRules } from "@/lib/services/marketing/reputation-regles";
import { publishDueReplies } from "@/lib/services/marketing/avis-auto-publication";
import {
  keepWithdrawnReplies,
  releaseLanguageHolds,
  scheduleAutoReplies,
  type NewGoogleReview,
  type WithdrawnReply,
} from "@/lib/services/marketing/avis-auto-programmation";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import {
  GOOGLE_PROVIDER,
  accessToken,
  connectManagers,
  establishmentConnection,
  establishmentConnections,
  googleConfigured,
  hasBusinessScope,
  isConnected,
  locationOf,
  orgConnection,
  safeError,
  type GoogleEstConfig,
  type GoogleOrgConfig,
  type GoogleSyncResult,
  type Tx,
} from "@/lib/services/marketing/google-connection";
import { GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { passClock } from "@/lib/google/publishing";
import { pickDueListings } from "@/lib/reputation/sync-budget";
import {
  OPEN_PUBLICATION,
  forgetSyncedReviews,
  releaseGooglePostData,
} from "@/lib/services/marketing/google-review-cleanup";
import {
  memeFiche,
  reglagesSuivis,
  retrouverFiche,
  suivreAdresses,
  toutesLesFiches,
} from "@/lib/services/marketing/google-fiche-deplacee";
import { recheckListingPhotos } from "@/lib/services/marketing/google-listing-photos";
import { recheckPublished } from "@/lib/services/marketing/google-moderation";
import { recordGoogleRating } from "@/lib/services/marketing/review-platforms";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import { notifyListingClosed, repliesBack } from "@/lib/services/marketing/google-avis-changements";
import { enregistrerAvis, type Passe } from "@/lib/services/marketing/google-avis-enregistrement";
import { lireFicheGoogle } from "@/lib/services/marketing/google-avis-lecture";

export { GoogleError, GOOGLE_PROVIDER };
const C = schema.integrationConnections;
/** Bouton existant « Se connecter avec Google » (Comptes à relier) : seule façon de relier Google à ALTAIR. */
export const GOOGLE_CONNECT_HREF = "/administration/connexions";

async function orgIsDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

/** État affichable (jamais de secret). */
export async function getGoogleStatus(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  const org = await orgConnection(ctx.organizationId, dbx);
  const cfg = (org?.publicConfig ?? {}) as GoogleOrgConfig;
  const conns = await establishmentConnections(ctx.organizationId, dbx);
  const ests = await listEstablishments(ctx, dbx);
  const [by] = cfg.connectedBy
    ? await dbx
        .select({ name: schema.users.displayName })
        .from(schema.users)
        .where(eq(schema.users.id, cfg.connectedBy))
    : [];
  return {
    configured: googleConfigured(),
    isDemo: await orgIsDemo(ctx.organizationId, dbx),
    connected: isConnected(org),
    hasToken: !!org?.secretEnc,
    businessScope: hasBusinessScope(org),
    status: org?.status ?? "not_configured",
    lastError: org?.lastError ?? null,
    account: cfg.account ?? null,
    connectedBy: by?.name ?? null,
    connectedAt: cfg.connectedAt ?? null,
    connectHref: GOOGLE_CONNECT_HREF,
    manageHref: `/connect/${GOOGLE_ACCOUNT_PROVIDER}`,
    emergencyStop: (await automationState(ctx.organizationId, dbx)).paused,
    establishments: ests.map(({ e }) => {
      const c = conns.find((x) => x.establishmentId === e.id) ?? null;
      const pc = (c?.publicConfig ?? {}) as GoogleEstConfig;
      return {
        id: e.id,
        name: e.name,
        location: locationOf(c),
        title: c && c.status !== "disabled" ? (pc.title ?? null) : null,
        address: pc.address ?? null,
        lastSyncAt: c?.lastSyncAt ?? null,
        lastError: c?.lastError ?? null,
        lastSync: pc.lastSync ?? null,
        backfillError: pc.backfillError ?? null,
      };
    }),
  };
}

async function requireConnected(ctx: AccessContext, dbx: DB) {
  const org = await orgConnection(ctx.organizationId, dbx);
  if (!org?.secretEnc || org.status === "disabled")
    throw new GoogleError("Compte Google non relié : reliez-le dans Réglages › Connexions.");
  return org;
}

/** Établissements Google accessibles avec la connexion (comptes, puis fiches de chaque compte). */
export async function listGoogleLocations(
  ctx: AccessContext,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
  /** Comptes que Google a refusé de lire : à dire à l'écran, sans cacher les fiches des autres. */
  skipped: string[] = [],
): Promise<GoogleLocation[]> {
  assertPermission(ctx, "connect.manage");
  await requireConnected(ctx, dbx);
  const token = await accessToken(ctx.organizationId, dbx, f, now);
  const out = await toutesLesFiches(token, f, skipped);
  // Une même fiche vue par deux comptes (personnel et groupe) n'apparaît qu'une fois : celle déjà choisie, sinon la première.
  const used = new Set((await establishmentConnections(ctx.organizationId, dbx)).map(locationOf));
  const byId = new Map<string, GoogleLocation>();
  for (const l of out) {
    const id = locationId(l.locationName);
    if (!byId.has(id) || used.has(l.locationName)) byId.set(id, l);
  }
  return [...byId.values()];
}

/** Une fiche Google ne suit qu'un établissement ALTAIR de l'organisation. */
async function assertListingFree(organizationId: string, establishmentId: string, locationName: string, dbx: DB | Tx) {
  const taken = (await establishmentConnections(organizationId, dbx)).some((c) => {
    const other = locationOf(c);
    return c.establishmentId !== establishmentId && !!other && locationId(other) === locationId(locationName);
  });
  if (taken) throw new GoogleError("Cet établissement Google est déjà relié à un autre établissement ALTAIR.");
}

/**
 * Relie un établissement ALTAIR à un établissement Google (choisi dans la liste relue chez Google, aucune valeur libre) ou le
 * délie (null). Changer d'établissement Google efface les avis lus de l'ancien (ils ne correspondent plus à la fiche suivie).
 */
export const setEstablishmentLocation = recommenceSiDoublon(setEstablishmentLocationUneFois);
async function setEstablishmentLocationUneFois(
  ctx: AccessContext,
  establishmentId: string,
  locationName: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
) {
  assertPermission(ctx, "connect.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  let loc: GoogleLocation | null = null;
  if (locationName !== null) {
    if (!isLocationName(locationName)) throw new GoogleError("Établissement Google invalide.");
    await assertListingFree(ctx.organizationId, establishmentId, locationName, dbx);
    loc = (await listGoogleLocations(ctx, now, dbx, f)).find((l) => l.locationName === locationName) ?? null;
    if (!loc) throw new GoogleError("Établissement Google introuvable avec cette connexion.");
  }
  return dbx.transaction(async (tx) => {
    // Deux personnes qui choisissent la même fiche au même moment : une à la fois, la seconde est refusée.
    await tx
      .select({ id: C.id })
      .from(C)
      .where(and(eq(C.organizationId, ctx.organizationId), eq(C.provider, GOOGLE_ACCOUNT_PROVIDER)))
      .for("update");
    if (loc) await assertListingFree(ctx.organizationId, establishmentId, loc.locationName, tx);
    const before = await establishmentConnection(ctx.organizationId, establishmentId, tx);
    const prev = locationOf(before);
    // Même fiche choisie à nouveau : ses chiffres et sa note restent affichés, elle est seulement relue.
    const same = !!loc && memeFiche(prev, loc.locationName);
    const publicConfig: GoogleEstConfig = loc
      ? {
          ...reglagesSuivis(same ? ((before!.publicConfig ?? {}) as GoogleEstConfig) : { lastSync: null }, loc),
          title: loc.title,
          address: loc.address,
          reviewUri: loc.reviewUri,
        }
      : {};
    const values = {
      status: loc ? ("connected" as const) : ("disabled" as const),
      publicConfig,
      lastSyncAt: null,
      lastError: null,
      secretEnc: null,
    };
    if (before) await tx.update(C).set(values).where(eq(C.id, before.id));
    else
      await tx
        .insert(C)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: GOOGLE_PROVIDER, ...values });
    let reviewsDeleted = 0,
      reviewsUnlinked = 0;
    let autopublishReset = false,
      publicationsCancelled = 0,
      postsCancelled = 0,
      postAutopublishReset = 0;
    // Même fiche passée sous un autre compte Google : rien n'est perdu, seules les adresses gardées suivent (C21-277).
    if (same && prev !== loc!.locationName)
      await suivreAdresses(tx, ctx.organizationId, establishmentId, prev!, loc!.locationName);
    if (prev && prev !== locationName && !same) {
      // La publication automatique a été confirmée pour l'ancienne fiche : elle ne vaut pas pour une autre fiche (ni après
      // un « délier puis relier »). Publications ouvertes annulées et réglage effacé AVANT d'oublier les avis, pour qu'aucun
      // historique relu ensuite ne soit publié sans nouvelle confirmation.
      const cancelled = await tx
        .update(schema.reviewPublications)
        .set({
          status: "cancelled",
          lastError: "Établissement Google changé.",
          nextAttemptAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.reviewPublications.organizationId, ctx.organizationId),
            eq(schema.reviewPublications.establishmentId, establishmentId),
            inArray(schema.reviewPublications.status, OPEN_PUBLICATION),
          ),
        )
        .returning({ id: schema.reviewPublications.id });
      publicationsCancelled = cancelled.length;
      const del = await tx
        .delete(schema.reviewAutopublish)
        .where(
          and(
            eq(schema.reviewAutopublish.organizationId, ctx.organizationId),
            eq(schema.reviewAutopublish.establishmentId, establishmentId),
          ),
        )
        .returning({ id: schema.reviewAutopublish.establishmentId });
      autopublishReset = del.length > 0;
      const r = await forgetSyncedReviews(tx, ctx.organizationId, establishmentId, new Date());
      reviewsDeleted = r.deleted;
      reviewsUnlinked = r.unlinked;
      // Actualités Google (v0.133) : préparées pour l'ancienne fiche, annulées ; publication automatique à reconfirmer.
      const gp = await releaseGooglePostData(
        tx,
        ctx.organizationId,
        establishmentId,
        "Établissement Google changé.",
        new Date(),
      );
      postsCancelled = gp.postsCancelled;
      postAutopublishReset = gp.postAutopublishReset;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "google.location_set",
      entityType: "establishment",
      entityId: establishmentId,
      before: { location: prev },
      after: {
        location: locationName,
        title: loc?.title ?? null,
        reviewsDeleted,
        reviewsUnlinked,
        autopublishReset,
        publicationsCancelled,
        postsCancelled,
        postAutopublishReset,
      },
    });
    return { reviewsDeleted, reviewsUnlinked };
  });
}

export const LISTING_CHANGED = "La fiche Google a changé pendant la lecture : relancez la lecture.";
class ListingChangedError extends GoogleError {}

/**
 * Synchronise les avis d'un établissement depuis Google : idempotent par identifiant Google (deux passes = mêmes lignes),
 * avis saisi à la main avec la même empreinte rattaché sans doublon, réponse Google recopiée, règles v0.90 sur les nouveaux
 * avis, publication automatique programmée. Audit seulement si quelque chose a changé ou en cas d'erreur (K-226).
 */
export async function syncGoogleReviews(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  f?: GoogleFetcher,
): Promise<GoogleSyncResult & { error: string | null }> {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (await orgIsDemo(ctx.organizationId, dbx))
    throw new GoogleError("Organisation de démonstration : aucune lecture chez Google.");
  await requireConnected(ctx, dbx);
  const conn = await establishmentConnection(ctx.organizationId, establishmentId, dbx);
  const location = locationOf(conn);
  if (!conn || !location) throw new GoogleError("Choisissez d'abord l'établissement Google correspondant.");
  const result: GoogleSyncResult = {
    added: 0,
    updated: 0,
    linked: 0,
    scheduled: 0,
    blocked: 0,
    errors: 0,
    truncated: false,
  };
  try {
    const prevCfg = (conn.publicConfig ?? {}) as GoogleEstConfig;
    const lu = await lireFicheGoogle(
      { organizationId: ctx.organizationId, establishmentId, location, prevCfg },
      now,
      dbx,
      f,
    );
    const { items, rating, insights, insightsError, backfillToken } = lu;
    let { insightsRefresh } = lu;
    result.truncated = !!backfillToken;
    const mapped = items.map(mapReview);
    result.errors = mapped.filter((m) => !m).length;
    await dbx.transaction(async (tx) => {
      // Compte Google déconnecté pendant la lecture (C12-017) : ses avis viennent d'être retirés, ils ne reviennent pas.
      const [compte] = await tx
        .select({ id: C.id })
        .from(C)
        .where(
          and(
            eq(C.organizationId, ctx.organizationId),
            eq(C.provider, GOOGLE_ACCOUNT_PROVIDER),
            isNull(C.establishmentId),
            isNotNull(C.secretEnc),
          ),
        )
        .for("share");
      // Même chose si la fiche a été déliée ou remplacée : la lecture de l'ancienne fiche ne la rétablit pas, le nouveau
      // choix reste.
      const [cur] = await tx.select().from(C).where(eq(C.id, conn.id)).for("update");
      if (!compte || !cur || locationOf(cur) !== location) throw new ListingChangedError(LISTING_CHANGED);
      // Fiche modifiée depuis ALTAIR pendant la lecture : les infos lues avant sont à relire.
      if (((cur.publicConfig ?? {}) as GoogleEstConfig).insightsRefresh && !prevCfg.insightsRefresh)
        insightsRefresh = true;
      const inserted: Passe["inserted"] = [];
      const fresh: NewGoogleReview[] = [];
      const withdrawn: WithdrawnReply[] = [];
      const told = new Set<string>();
      const answered = mapped.flatMap((g) => (g?.reply ? [g.externalId] : []));
      await repliesBack(tx, ctx.organizationId, establishmentId, answered, now);
      const passe: Passe = { tx, ctx, establishmentId, now, result, inserted, fresh, withdrawn, told };
      for (const g of mapped) if (g) await enregistrerAvis(passe, g);
      if (inserted.length)
        for (const id of (
          await applyReviewRules(
            tx,
            ctx,
            establishmentId,
            inserted,
            todayParis(now),
            inserted.length === 1 ? "single" : "import",
            { actorId: null },
          )
        ).told)
          told.add(id);
      const sch = await scheduleAutoReplies(tx, ctx, establishmentId, fresh, now, told);
      await keepWithdrawnReplies(tx, ctx, establishmentId, withdrawn, now);
      result.scheduled = sch.scheduled + (await releaseLanguageHolds(tx, ctx, establishmentId, now));
      result.blocked = sch.blocked;
      await notifyListingClosed(tx, ctx.organizationId, establishmentId, prevCfg.insights?.info, insights?.info);
      // « Mes notes partout » (v0.396) : relevé du jour de la note Google, pour la tendance.
      if (rating) await recordGoogleRating(tx, ctx.organizationId, establishmentId, rating, now);
      await tx
        .update(C)
        .set({
          lastSyncAt: now,
          lastError: null,
          publicConfig: {
            ...prevCfg,
            lastSync: result,
            insights,
            insightsError,
            insightsRefresh,
            backfillToken,
            backfillDone: lu.backfillDone,
            backfillError: lu.backfillError,
            backfillFailures: lu.backfillFailures,
            backfillCheckedAt: lu.backfillCheckedAt,
            accessAlertAt: null,
            // Fiche renommée ou déplacée sur Google (tour 81) : ALTAIR gardait le nom et l'adresse du jour de la liaison.
            ...(insights?.info?.title ? { title: insights.info.title } : {}),
            ...(insights?.info?.address ? { address: insights.info.address } : {}),
            ...(rating ? { rating: { ...rating, at: now.toISOString() } } : {}),
          } satisfies GoogleEstConfig,
        })
        .where(eq(C.id, conn.id));
      if (result.added || result.updated || result.linked || result.errors || conn.lastError)
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "google.sync",
          entityType: "establishment",
          entityId: establishmentId,
          after: result,
        });
    });
    return { ...result, error: null };
  } catch (e) {
    const error = safeError(e);
    if (e instanceof ListingChangedError) return { ...result, error };
    if (!(e instanceof GoogleError)) console.error("[google] synchronisation", establishmentId, e);
    if (refusDurable(e) && (await retrouverFiche(conn, ctx.userId, now, dbx, f)))
      return syncGoogleReviews(ctx, establishmentId, now, dbx, f);
    await noterErreur(e, error, { ctx, conn, location, establishmentId, result, now, dbx });
    return { ...result, error };
  }
}

/** Droits retirés sur la fiche, ou fiche introuvable à cette adresse : réessayer ne suffit pas. */
const refusDurable = (e: unknown) =>
  e instanceof GoogleError && ((e.code === "no_access" && e.detail === "rights") || e.status === 404);

/** L'erreur reste sur CETTE fiche : un refus de Google sur une fiche (ou un quota passager) ne coupe jamais les autres
 * établissements ni la connexion du compte. Seul un accès retiré par Google (`invalid_grant`) met le compte en erreur.
 */
async function noterErreur(
  e: unknown,
  error: string,
  {
    ctx,
    conn,
    location,
    establishmentId,
    result,
    now,
    dbx,
  }: {
    ctx: AccessContext;
    conn: typeof C.$inferSelect;
    location: string;
    establishmentId: string;
    result: GoogleSyncResult;
    now: Date;
    dbx: DB;
  },
) {
  const prev = (conn.publicConfig ?? {}) as GoogleEstConfig;
  // Refus durable (droits, fiche introuvable) : les personnes qui gèrent les connexions sont prévenues une seule fois.
  const lasting = refusDurable(e);
  const alert = lasting && !prev.accessAlertAt;
  await dbx.transaction(async (tx) => {
    const [mine] = await tx.select().from(C).where(eq(C.id, conn.id)).for("update");
    if (!mine || locationOf(mine) !== location) return; // l'erreur concernait l'ancienne fiche
    await tx
      .update(C)
      .set({
        lastError: error,
        lastSyncAt: now,
        ...(alert
          ? {
              publicConfig: {
                ...(mine.publicConfig as GoogleEstConfig),
                accessAlertAt: now.toISOString(),
              } satisfies GoogleEstConfig,
            }
          : {}),
      })
      .where(eq(C.id, conn.id));
    if (alert)
      await notify(tx, ctx.organizationId, await connectManagers(tx, ctx.organizationId), {
        kind: "avis_alerte",
        title: `Fiche Google non lue : ${prev.title ?? "un établissement"}`,
        body: `${error} Les autres établissements continuent. Vérifiez la fiche choisie dans Réglages › Connexions.`,
        href: "/administration/connexions",
      });
    // Journal : seulement quand l'erreur change (sinon une ligne par minute tant qu'elle dure).
    if (conn.lastError !== error)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "google.sync",
        entityType: "establishment",
        entityId: establishmentId,
        after: { ...result, error },
      });
  });
}

/* ───────── Planificateur ───────── */

/**
 * Passe du planificateur (chaque minute) : pour chaque organisation réelle (ni démonstration, ni suspendue) dont le compte
 * Google est relié, synchronise les établissements reliés (sync-budget.ts) avec les droits relus de la personne qui a connecté
 * Google, publie les réponses dues, puis relit les publications récentes chez Google. Organisations isolées.
 */
export async function runGoogleReviews(now: Date = new Date(), dbx: DB = defaultDb, f?: GoogleFetcher) {
  const out = { orgs: 0, synced: 0, added: 0, published: 0, rejected: 0 };
  const clock = passClock(now);
  if (!googleConfigured()) return out;
  const suite = chacun("avis Google");
  // Message nettoyé : une erreur de Google peut répéter le jeton qui lui a été envoyé.
  const rater = (orgId: string, e: unknown) =>
    suite.rater(`organisation ${orgId}`, new Error(e instanceof PermissionDeniedError ? e.message : safeError(e)));
  // Avant la v0.899, le refus d'une seule fiche mettait tout le compte en erreur : ces comptes sont rouverts d'eux-mêmes.
  await dbx
    .update(C)
    .set({ status: "connected", lastError: null })
    .where(
      and(
        eq(C.provider, GOOGLE_ACCOUNT_PROVIDER),
        isNull(C.establishmentId),
        isNotNull(C.secretEnc),
        eq(C.status, "error"),
        or(like(C.lastError, "Accès refusé par Google%"), like(C.lastError, "Accès API non accordé par Google%")),
      ),
    );
  const orgs = await dbx
    .select({ c: C })
    .from(C)
    .innerJoin(schema.organizations, eq(schema.organizations.id, C.organizationId))
    .where(
      and(
        eq(C.provider, GOOGLE_ACCOUNT_PROVIDER),
        isNull(C.establishmentId),
        isNotNull(C.secretEnc),
        eq(C.status, "connected"),
        eq(schema.organizations.isDemo, false),
        // Accès arrêté : un avis lu sans personne à prévenir ne serait plus jamais signalé (C16-165).
        moduleOuvert(C.organizationId, "marketing"),
      ),
    );
  // v0.638 (audit MKX-09) : les fiches de toutes les organisations partagent le quota Google ; elles sont choisies
  // ensemble (les moins récemment lues d'abord, au plus REVIEW_READS_PER_MINUTE par minute) puis lues organisation par organisation.
  const ready: { orgId: string; ctx: AccessContext; listings: Awaited<ReturnType<typeof establishmentConnections>> }[] =
    [];
  for (const { c } of orgs) {
    if (!hasBusinessScope(c)) continue; // compte relié sans le droit sur les fiches : rien à lire
    try {
      // Aucune fiche Google choisie pour la Réputation : rien à lire ni à publier, la connexion n'est jamais touchée.
      const listings = (await establishmentConnections(c.organizationId, dbx)).filter(
        (e) => e.establishmentId && locationOf(e),
      );
      if (!listings.length) continue;
      out.orgs++;
      // Compte relié avant la v0.132 (sans `connectedBy`) : la personne est retrouvée dans le journal de la connexion.
      const by =
        ((c.publicConfig ?? {}) as GoogleOrgConfig).connectedBy ??
        (await connectedByFromAudit(c.organizationId, c.id, dbx));
      const ctx = by ? await activeContext(by, c.organizationId, dbx) : null;
      // Droits relus : gérer les avis ET accès à tous les établissements (sinon des établissements seraient ignorés en silence).
      if (!ctx || !hasPermission(ctx, "reviews.manage") || ctx.establishmentIds !== null) {
        const lastError = by
          ? "La personne qui a relié le compte Google n'a plus les droits nécessaires (avis et accès à tous les établissements) : une personne qui les a doit relier à nouveau le compte Google."
          : "ALTAIR ne sait plus qui a relié le compte Google. Une personne qui a les droits sur les avis et l'accès à tous les établissements doit le relier à nouveau pour lire les avis.";
        await dbx.transaction(async (tx) => {
          const [stopped] = await tx
            .update(C)
            .set({ status: "error", lastError })
            .where(and(eq(C.id, c.id), eq(C.secretEnc, c.secretEnc!), eq(C.status, "connected")))
            .returning({ id: C.id });
          if (!stopped) return; // compte relié à nouveau entre-temps
          await notify(tx, c.organizationId, await connectManagers(tx, c.organizationId), {
            kind: "avis_alerte",
            title: "Google : les avis ne sont plus lus",
            body: lastError,
            href: "/administration/connexions",
          });
          await writeAudit(tx, {
            organizationId: c.organizationId,
            userId: null,
            action: "google.sync_stopped",
            entityType: "integration",
            entityId: c.id,
            after: { reason: by ? "rights" : "unknown_user" },
          });
        });
        continue;
      }
      ready.push({
        orgId: c.organizationId,
        ctx,
        listings: listings.filter((e) => e.establishmentId && canAccessEstablishment(ctx, e.establishmentId)),
      });
    } catch (e) {
      rater(c.organizationId, e);
    }
  }
  const due = pickDueListings(
    ready.flatMap((r) =>
      r.listings.map((e) => ({ key: e.id, lastSyncAt: e.lastSyncAt, failing: !!e.lastError, orgId: r.orgId })),
    ),
    now,
  );
  for (const r of ready) {
    try {
      for (const d of due) {
        if (d.orgId !== r.orgId) continue;
        const e = r.listings.find((x) => x.id === d.key)!;
        const res = await syncGoogleReviews(r.ctx, e.establishmentId!, clock(), dbx, f);
        out.synced++;
        out.added += res.added;
      }
      out.published += (await publishDueReplies(r.orgId, clock(), dbx, f)).published;
      out.rejected += (await recheckPublished(r.orgId, clock(), dbx, f)).rejected;
      await recheckListingPhotos(r.orgId, clock(), dbx, f);
    } catch (e) {
      rater(r.orgId, e);
    }
  }
  suite.conclure();
  return out;
}

/** Dernière personne qui a relié le compte Google d'après le journal (`connect.google_account`), pour un compte relié sans `connectedBy`. */
async function connectedByFromAudit(organizationId: string, connectionId: string, dbx: DB): Promise<string | null> {
  const A = schema.auditLog;
  const [r] = await dbx
    .select({ userId: A.userId })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.action, "connect.google_account"),
        eq(A.entityId, connectionId),
        isNotNull(A.userId),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  return r?.userId ?? null;
}

async function activeContext(userId: string, organizationId: string, dbx: DB) {
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  return loadAccessContext(userId, organizationId, dbx);
}
