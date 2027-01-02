import { parAffichage } from "@/lib/cache/par-affichage";
import { noticeDisconnected } from "@/lib/services/account/owner-notices";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { TtlCache } from "@/lib/cache/ttl";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { encryptionAvailable, seal, open } from "@/lib/auth/secret-box";
import {
  metaLoginUrl,
  type MetaPage,
  type MetaFetcher,
  declinedMetaScopes,
  declinedUses,
  exchangeMetaCode,
  listMetaPages,
  MetaError,
  verifyPage,
  type MetaConnection,
  instagramProfile,
  readPageInfo,
  readPageRatings,
  type PageRecommendation,
} from "@/lib/social/meta";
import { metaRenewal, type MetaExpiry } from "@/lib/social/renouvellement";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { markMetaRevoked, markMetaUnreadable } from "@/lib/services/marketing/social-acces";
import { retenirPourAutrePage } from "@/lib/services/marketing/social-page-changee";
import {
  IC,
  META_PROVIDER,
  metaAppConfig,
  type MetaAppConfig,
  SocialError,
} from "@/lib/services/marketing/social-commun";

/* ──────────────── Connexion Meta ──────────────── */

type MetaConfig = {
  pageId: string;
  pageName: string | null;
  igUserId: string | null;
  igUsername: string | null;
  tokenHint: string;
  via?: "facebook" | "jeton";
  /** Autorisations décochées dans la fenêtre Facebook (tour 75). */
  refused?: string[];
  /** Fin de l'accès lue chez Meta, et ce qui a déjà été annoncé (tour 83). Une nouvelle liaison repart de zéro. */
  expiry?: MetaExpiry | null;
  renewalTold?: "bientot" | "termine" | null;
};
/** Page rendue par Facebook, avec les autorisations décochées ce jour-là. */
type GrantedPage = MetaPage & { refused?: string[] };
/** Connexion en attente du choix de la page (la personne administre plusieurs pages) : pages proposées, sans jeton. */
type MetaChoices = { choices: { id: string; name: string; igUsername: string | null }[] };
/**
 * Choix en attente gardé à part de la connexion en service (audit ChatGPT SEC-12) : la page déjà reliée continue de
 * publier jusqu'au choix, réservé à la personne qui a ouvert la fenêtre Facebook et valable une heure.
 */
type MetaPending = MetaChoices & { enc: string; by: string; exp: number };
const META_PENDING_MS = 60 * 60_000;
function metaPending(cfg: unknown, userId: string, now: Date): MetaPending | null {
  const p = (cfg as { pending?: MetaPending } | null)?.pending;
  if (!p || typeof p.enc !== "string" || !Array.isArray(p.choices)) return null;
  return p.by === userId && p.exp > now.getTime() ? p : null;
}

async function metaRow(organizationId: string, establishmentId: string, dbx: DB) {
  return parAffichage(dbx, ["connexion Meta", organizationId, establishmentId], async () => {
    const [c] = await dbx
      .select()
      .from(IC)
      .where(
        and(
          eq(IC.organizationId, organizationId),
          eq(IC.provider, META_PROVIDER),
          eq(IC.establishmentId, establishmentId),
        ),
      );
    return c ?? null;
  });
}

/** État affichable de la connexion Meta (jamais le jeton). « awaiting » : aucun accès Meta enregistré. */
export async function getMetaStatus(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await metaRow(ctx.organizationId, establishmentId, dbx);
  const cfg = (c?.publicConfig ?? null) as (Partial<MetaConfig> & Partial<MetaChoices>) | null;
  const pending = metaPending(cfg, ctx.userId, now);
  const choices = pending
    ? pending.choices
    : c?.status === "pending_verification" && Array.isArray(cfg?.choices)
      ? cfg.choices
      : [];
  const state = choices.length
    ? ("choose" as const)
    : !c?.secretEnc
      ? ("awaiting" as const)
      : c.status === "connected"
        ? ("connected" as const)
        : c.status === "error"
          ? ("error" as const)
          : ("pending" as const);
  const app = metaAppConfig();
  return {
    state,
    choices,
    pageId: cfg?.pageId ?? null,
    pageName: cfg?.pageName ?? null,
    igUsername: cfg?.igUsername ?? null,
    hasInstagram: !!cfg?.igUserId,
    tokenHint: cfg?.tokenHint ?? null,
    lastError: c?.lastError ?? null,
    /** Ce que Facebook n'a pas autorisé (« publier sur Instagram »), ou null. */
    refused: state === "connected" ? declinedUses(cfg?.refused) : null,
    /** Accès qui se termine bientôt, ou déjà terminé : à renouveler en reliant de nouveau (tour 83). */
    renewal: state === "connected" ? metaRenewal(cfg?.expiry, !!cfg?.igUserId, now) : null,
    lastSyncAt: c?.lastSyncAt ?? null,
    appReady: app.ok,
    appReason: app.ok ? null : app.reason,
  };
}

/* ──────────────── Connexion Meta en un clic (v0.449) ──────────────── */

export function requireMetaApp(): Extract<MetaAppConfig, { ok: true }> {
  const c = metaAppConfig();
  if (!c.ok) throw new SocialError(c.reason);
  return c;
}
export const META_FLOW_TTL_MS = 10 * 60_000;
export interface MetaFlow {
  s: string;
  o: string;
  u: string;
  e: string;
  b: string;
  exp: number;
  /** « ads » : connexion « Publicité Meta (lecture) » (v0.639), même adresse de retour. */
  p?: "ads";
}
/** Page où revenir après la connexion : Réglages › Connexions (v0.569), ou Instagram, Facebook, Réseaux sociaux. */
export const metaBack = (back: string | null | undefined) =>
  back && /^\/(instagram|facebook|reseaux-sociaux|administration\/connexions)(\/[a-z-]*)?$/.test(back)
    ? back
    : "/administration/connexions";

/** Début de connexion : adresse de la fenêtre Facebook et cookie chiffré qui protège le retour. */
export async function beginMetaConnect(
  ctx: AccessContext,
  establishmentId: string,
  back: string | null,
  dbx: DB = defaultDb,
  now = new Date(),
): Promise<{ url: string; cookie: string }> {
  assertPermission(ctx, "connect.manage");
  const app = requireMetaApp();
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const flow: MetaFlow = {
    s: randomBytes(24).toString("base64url"),
    o: ctx.organizationId,
    u: ctx.userId,
    e: e.id,
    b: metaBack(back),
    exp: now.getTime() + META_FLOW_TTL_MS,
  };
  const cfg = ((await metaRow(ctx.organizationId, e.id, dbx))?.publicConfig ?? null) as Partial<MetaConfig> | null;
  const renew = !!metaRenewal(cfg?.expiry, !!cfg?.igUserId, now);
  return { url: metaLoginUrl(app.appId, app.redirectUri, flow.s, renew), cookie: seal(JSON.stringify(flow)) };
}

export function readMetaFlow(raw: string | null | undefined): MetaFlow | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(open(raw)) as MetaFlow;
    return f && typeof f.s === "string" && typeof f.e === "string" ? f : null;
  } catch {
    return null;
  }
}

/** Enregistre une page choisie (jeton de page chiffré) : la connexion est « connectée » d'emblée, la page vient d'être lue chez Meta. */
/** Nombre de commentaires à répondre, gardé dix minutes : l'accueil de l'appli s'ouvre souvent, Meta limite les lectures. */
export const waitingCache = new TtlCache<number | null>(10 * 60_000, 500);
export const waitingKey = (establishmentId: string, network: "instagram" | "facebook") =>
  `${establishmentId}:${network}`;
/** Page reliée, changée ou retirée (tour 185) : le nombre lu avec l'ancien accès restait dix minutes sur « Aujourd'hui ». */
function oublierCommentaires(establishmentId: string) {
  waitingCache.delete(waitingKey(establishmentId, "instagram"));
  waitingCache.delete(waitingKey(establishmentId, "facebook"));
}

const storeMetaPage = recommenceSiDoublon(storeMetaPageUneFois);
async function storeMetaPageUneFois(
  ctx: AccessContext,
  establishmentId: string,
  page: GrantedPage,
  dbx: DB,
  now: Date,
) {
  const publicConfig: MetaConfig = {
    pageId: page.id,
    pageName: page.name,
    igUserId: page.igUserId,
    igUsername: page.igUsername,
    tokenHint: page.token.slice(-4),
    via: "facebook",
    ...(page.refused?.length ? { refused: page.refused } : {}),
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id })
      .from(IC)
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.provider, META_PROVIDER),
          eq(IC.establishmentId, establishmentId),
        ),
      )
      .for("update");
    const values = {
      status: "connected" as const,
      secretEnc: seal(page.token),
      publicConfig,
      lastError: null,
      lastSyncAt: now,
    };
    if (row) await tx.update(IC).set(values).where(eq(IC.id, row.id));
    else
      await tx
        .insert(IC)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: META_PROVIDER, ...values });
    await retenirPourAutrePage(tx, ctx, establishmentId, page);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.meta_connect",
      entityType: "integration",
      entityId: establishmentId,
      establishmentId,
      after: {
        pageId: page.id,
        pageName: page.name,
        instagram: page.igUsername,
        tokenHint: publicConfig.tokenHint,
        via: "facebook",
        ...(page.refused?.length ? { refused: page.refused } : {}),
        ok: true,
      },
    });
  });
  oublierCommentaires(establishmentId);
}

/**
 * Plusieurs pages rendues par Facebook : celle qui se relie sans demander, ou null (la personne choisit). Accès refusé ou à
 * renouveler : la même page qu'avant. Première liaison : la seule qui a Instagram, sauf si elle est déjà celle d'un autre
 * restaurant. Avant (C07-233), « Relier de nouveau » pouvait donner à un restaurant sans Instagram la page de son voisin.
 */
async function pageEvidente(
  ctx: AccessContext,
  establishmentId: string,
  pages: GrantedPage[],
  dbx: DB,
  now: Date,
): Promise<GrantedPage | null> {
  const rows = await dbx
    .select({ establishmentId: IC.establishmentId, status: IC.status, cfg: IC.publicConfig })
    .from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, META_PROVIDER), isNotNull(IC.secretEnc)));
  const ici = rows.find((r) => r.establishmentId === establishmentId);
  const cfg = (ici?.cfg ?? null) as Partial<MetaConfig> | null;
  if (cfg?.pageId) {
    const reprise = ici!.status === "error" || !!metaRenewal(cfg.expiry, !!cfg.igUserId, now);
    return (reprise && pages.find((p) => p.id === cfg.pageId)) || null;
  }
  const ailleurs = new Set(rows.map((r) => (r.cfg as Partial<MetaConfig> | null)?.pageId));
  const withIg = pages.filter((p) => p.igUserId);
  return withIg.length === 1 && !ailleurs.has(withIg[0]!.id) ? withIg[0]! : null;
}

/**
 * Retour de la fenêtre Facebook : échange du code, jeton longue durée, pages administrées. Une seule page (ou une
 * évidente, `pageEvidente`) : reliée tout de suite. Plusieurs : la personne choisit (jetons gardés chiffrés en attendant, jamais affichés).
 */
export async function finishMetaConnect(
  ctx: AccessContext,
  params: { code?: string | null; state?: string | null; error?: string | null },
  flowCookie: string | null | undefined,
  dbx: DB = defaultDb,
  now = new Date(),
  fetcher?: MetaFetcher,
): Promise<{ back: string; linked: string | null }> {
  assertPermission(ctx, "connect.manage");
  const app = requireMetaApp();
  const flow = readMetaFlow(flowCookie);
  const back = flow?.b ?? "/administration/connexions";
  if (params.error)
    throw new SocialError(
      params.error === "access_denied"
        ? "Connexion annulée sur Facebook : rien n'a été enregistré."
        : "Facebook a refusé la connexion : réessayez.",
    );
  if (
    !flow ||
    flow.p === "ads" ||
    flow.exp < now.getTime() ||
    !params.state ||
    flow.s !== params.state ||
    flow.o !== ctx.organizationId ||
    flow.u !== ctx.userId ||
    !params.code
  )
    throw new SocialError("Demande de connexion expirée ou invalide : relancez « Relier Facebook et Instagram ».");
  const e = await requireEstablishment(ctx, flow.e, dbx);
  let pages: GrantedPage[];
  try {
    const userToken = await exchangeMetaCode(app, params.code, fetcher);
    const [found, refused] = await Promise.all([
      listMetaPages(userToken, fetcher),
      declinedMetaScopes(userToken, fetcher),
    ]);
    pages = found.map((p) => ({ ...p, refused }));
  } catch (err) {
    if (err instanceof MetaError) throw new SocialError(err.message);
    throw err;
  }
  if (!pages.length)
    throw new SocialError(
      "Aucune page Facebook trouvée : vous devez être administrateur de la page du restaurant, et la cocher dans la fenêtre Facebook.",
    );
  const only = pages.length === 1 ? pages[0]! : await pageEvidente(ctx, e.id, pages, dbx, now);
  if (only) {
    await storeMetaPage(ctx, e.id, only, dbx, now);
    return { back, linked: only.igUsername ? `${only.name} et @${only.igUsername}` : only.name };
  }
  // Plusieurs pages : choix à faire dans ALTAIR, gardé à part ; la connexion en service n'est pas touchée.
  const pending: MetaPending = {
    choices: pages.map((p) => ({ id: p.id, name: p.name, igUsername: p.igUsername })),
    enc: seal(JSON.stringify(pages)),
    by: ctx.userId,
    exp: now.getTime() + META_PENDING_MS,
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id, publicConfig: IC.publicConfig })
      .from(IC)
      .where(
        and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, META_PROVIDER), eq(IC.establishmentId, e.id)),
      )
      .for("update");
    if (row) {
      const cfg = { ...((row.publicConfig as Record<string, unknown> | null) ?? {}) };
      delete cfg.choices;
      await tx
        .update(IC)
        .set({ publicConfig: { ...cfg, pending } })
        .where(eq(IC.id, row.id));
    } else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        provider: META_PROVIDER,
        status: "pending_verification" as const,
        publicConfig: { pending },
        lastError: null,
      });
  });
  return { back, linked: null };
}

/** Choix de la page parmi celles rendues par Facebook. */
export async function chooseMetaPage(
  ctx: AccessContext,
  establishmentId: string,
  pageId: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertPermission(ctx, "connect.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const c = await metaRow(ctx.organizationId, e.id, dbx);
  const pending = metaPending(c?.publicConfig, ctx.userId, now);
  const legacy = !pending && c?.secretEnc && c.status === "pending_verification" ? c.secretEnc : null;
  if (!pending && !legacy)
    throw new SocialError(
      "Aucun choix de page en attente (ou choix expiré) : relancez « Relier Facebook et Instagram ».",
    );
  let pages: GrantedPage[];
  try {
    pages = JSON.parse(open(pending ? pending.enc : legacy!)) as GrantedPage[];
  } catch {
    throw new SocialError("Choix expiré : relancez « Relier Facebook et Instagram ».");
  }
  const page = Array.isArray(pages) ? pages.find((p) => p.id === pageId) : undefined;
  if (!page) throw new SocialError("Page introuvable dans la liste rendue par Facebook.", { code: "introuvable" });
  await storeMetaPage(ctx, e.id, page, dbx, now);
  return page.igUsername ? `${page.name} et @${page.igUsername}` : page.name;
}

/** Enregistre le jeton de page Meta (chiffré) et le vérifie aussitôt ; la connexion n'est « connectée » qu'après vérification. */
export const saveMetaConnection = recommenceSiDoublon(saveMetaConnectionUneFois);
async function saveMetaConnectionUneFois(
  ctx: AccessContext,
  establishmentId: string,
  rawToken: string,
  rawPageId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "connect.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const token = rawToken.trim(),
    pageId = rawPageId.trim();
  if (!/^[A-Za-z0-9_.|-]{30,600}$/.test(token))
    throw new SocialError("Jeton Meta invalide : copiez-le en entier, sans espace.");
  if (!/^\d{3,30}$/.test(pageId)) throw new SocialError("Identifiant de page Facebook invalide (chiffres seulement).");
  if (!encryptionAvailable())
    throw new SocialError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const existing = await metaRow(ctx.organizationId, establishmentId, dbx);
  // Une faute de frappe ne coupe pas une page qui publie (C07-210) : le nouveau code est essayé avant de remplacer.
  if (existing?.secretEnc && existing.status === "connected") {
    try {
      await verifyPage(token, pageId, fetcher);
    } catch (e) {
      if (!(e instanceof MetaError)) throw e;
      throw new SocialError(`Rien n'a changé, la page déjà reliée le reste. ${e.message}`);
    }
  }
  const base: MetaConfig = { pageId, pageName: null, igUserId: null, igUsername: null, tokenHint: token.slice(-4) };
  const values = {
    status: "pending_verification" as const,
    secretEnc: seal(token),
    lastError: null,
    publicConfig: base,
  };
  if (existing) await dbx.update(IC).set(values).where(eq(IC.id, existing.id));
  else
    await dbx
      .insert(IC)
      .values({ organizationId: ctx.organizationId, establishmentId, provider: META_PROVIDER, ...values });
  // Connexion retirée ou changée pendant la vérification (C12-036) : le dernier geste l'emporte.
  const encore = and(
    eq(IC.organizationId, ctx.organizationId),
    eq(IC.provider, META_PROVIDER),
    eq(IC.establishmentId, establishmentId),
    eq(IC.secretEnc, values.secretEnc),
  );
  let result: { ok: boolean; error: string | null };
  let pageName: string | null = null;
  try {
    const v = await verifyPage(token, pageId, fetcher);
    pageName = v.pageName;
    await dbx.transaction(async (tx) => {
      const [relie] = await tx
        .update(IC)
        .set({
          status: "connected",
          lastError: null,
          lastSyncAt: new Date(),
          publicConfig: { ...base, pageName: v.pageName, igUserId: v.igUserId, igUsername: v.igUsername },
        })
        .where(encore)
        .returning({ id: IC.id });
      if (relie) await retenirPourAutrePage(tx, ctx, establishmentId, { id: pageId, name: v.pageName });
    });
    result = { ok: true, error: null };
  } catch (e) {
    const error = e instanceof MetaError ? e.message : "Erreur technique pendant la vérification.";
    if (!(e instanceof MetaError)) console.error("[réseaux sociaux] vérification Meta", e);
    await dbx.update(IC).set({ status: "error", lastError: error }).where(encore);
    result = { ok: false, error };
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "social.meta_connect",
    entityType: "integration",
    entityId: establishmentId,
    establishmentId,
    after: { pageId, pageName, tokenHint: base.tokenHint, ...result },
  });
  oublierCommentaires(establishmentId);
  return result;
}

/** Retire la connexion Meta : le jeton est effacé, les publications planifiées restent en attente d'accès (à valider si une autre page est reliée). */
export async function disconnectMeta(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(IC)
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.provider, META_PROVIDER),
          eq(IC.establishmentId, establishmentId),
        ),
      )
      .returning({ id: IC.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "social.meta_disconnect",
      entityType: "integration",
      entityId: establishmentId,
      establishmentId,
    });
    if (gone.length) await noticeDisconnected(tx, ctx, "meta", establishmentId);
  });
  oublierCommentaires(establishmentId);
}

/**
 * Publications parties sur une autre page que celle reliée aujourd'hui (tour 184). Meta répond alors « n'existe pas ou droit
 * manquant » : ALTAIR les disait retirées du réseau, et les commentaires demandaient de relier une page qui venait de l'être.
 * Facebook porte sa page dans l'identifiant ; pour Instagram, le journal dit quelle page était reliée ce jour-là. Dans le
 * doute (journal sans trace), la publication est lue comme avant.
 */
export async function surAutrePage(
  organizationId: string,
  establishmentId: string,
  pageId: string,
  dbx: DB,
): Promise<(network: "instagram" | "facebook", externalId: string, publishedAt: Date | null) => boolean> {
  const A = schema.auditLog;
  const links = await dbx
    .select({ at: A.createdAt, pageId: sql<string | null>`${A.after}->>'pageId'` })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "integration"),
        eq(A.entityId, establishmentId),
        eq(A.action, "social.meta_connect"),
        sql`${A.after}->>'ok' = 'true'`,
      ),
    )
    .orderBy(A.createdAt);
  return (network, externalId, publishedAt) => {
    if (network === "facebook" && externalId.includes("_")) return !externalId.startsWith(`${pageId}_`);
    const then = publishedAt && links.findLast((l) => l.at <= publishedAt)?.pageId;
    return !!then && then !== pageId;
  };
}

/** Délai entre deux recherches du compte Instagram quand la page n'en avait pas encore. */
const IG_RECHECK_MS = 5 * 60_000;

export async function activeConnection(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  fetcher?: MetaFetcher,
): Promise<MetaConnection | null> {
  const c = await metaRow(organizationId, establishmentId, dbx);
  if (!c?.secretEnc || c.status !== "connected" || !encryptionAvailable()) return null;
  const cfg = c.publicConfig as MetaConfig;
  let token: string;
  try {
    token = open(c.secretEnc);
  } catch {
    // Clé de chiffrement changée ou accès abîmé (tour 6 Marketing) : les pages s'affichent avec « connexion en
    // erreur, reliez de nouveau » au lieu d'une erreur 500.
    await markMetaUnreadable(c, dbx);
    return null;
  }
  const conn: MetaConnection = { token, pageId: cfg.pageId, igUserId: cfg.igUserId };
  // Instagram rattaché à la page APRÈS la liaison : on le retrouve seul, sans « Relier de nouveau ».
  if (!conn.igUserId && (!c.lastSyncAt || Date.now() - c.lastSyncAt.getTime() > IG_RECHECK_MS)) {
    let found: Awaited<ReturnType<typeof verifyPage>> | null = null;
    try {
      found = await verifyPage(conn.token, conn.pageId, fetcher);
    } catch (e) {
      if (e instanceof MetaError && e.revoked) {
        await markMetaRevoked(c, new Date(), dbx);
        return null;
      }
      found = null; // Meta indisponible : on réessaiera au prochain passage.
    }
    // Page changée ou retirée pendant la recherche (C12-053) : l'Instagram de l'ancienne page ne la remplace pas.
    const [encore] = await dbx
      .update(IC)
      .set({
        lastSyncAt: new Date(),
        ...(found?.igUserId
          ? {
              publicConfig: {
                ...cfg,
                pageName: found.pageName,
                igUserId: found.igUserId,
                igUsername: found.igUsername,
              },
            }
          : {}),
      })
      .where(connexionInchangee(c))
      .returning({ id: IC.id });
    if (!encore) return null;
    if (found?.igUserId) {
      conn.igUserId = found.igUserId;
      await writeAudit(dbx, {
        organizationId,
        userId: null,
        action: "social.meta_instagram_found",
        entityType: "integration",
        entityId: establishmentId,
        establishmentId,
        after: { igUsername: found.igUsername },
      });
    }
  }
  return conn;
}

/**
 * Page reliée et accès lisible, sans rien demander à Meta ni rien écrire : pour l'accueil et les écrans qui veulent
 * seulement savoir si c'est relié. `activeConnection`, elle, peut appeler Meta et changer l'état pendant qu'un autre le lit.
 */
export async function metaLinked(organizationId: string, establishmentId: string, dbx: DB): Promise<boolean> {
  const c = await metaRow(organizationId, establishmentId, dbx);
  if (!c?.secretEnc || c.status !== "connected" || !encryptionAvailable()) return false;
  try {
    return !!open(c.secretEnc);
  } catch {
    return false;
  }
}

/** Connexion vérifiée de l'établissement, sinon une erreur lisible (pages Profil et Ma page). */
export async function requireConnection(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<MetaConnection> {
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) throw new SocialError("Reliez d'abord Facebook et Instagram (Réglages › Connexions).");
  return conn;
}
/**
 * Connexion Meta active de l'établissement pour les commentaires et la comparaison (v0.699,
 * `social-engagement.ts`) : jeton de la page et nom du compte Instagram relié. null = rien de relié.
 */
export async function engagementConnection(
  organizationId: string,
  establishmentId: string,
  dbx: DB,
  fetcher?: MetaFetcher,
): Promise<{ conn: MetaConnection; igUsername: string | null } | null> {
  const conn = await activeConnection(organizationId, establishmentId, dbx, fetcher);
  if (!conn) return null;
  const row = await metaRow(organizationId, establishmentId, dbx);
  return { conn, igUsername: (row?.publicConfig as MetaConfig | undefined)?.igUsername ?? null };
}
export const metaMessage = (e: unknown) => {
  if (e instanceof MetaError) return new SocialError(e.message);
  return e;
};

/** Profil Instagram (lecture seule). null quand rien n'est relié. */
export async function getInstagramProfile(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx, fetcher);
  if (!conn) return null;
  if (!conn.igUserId)
    throw new SocialError(
      "Aucun compte Instagram professionnel n'est rattaché à votre page Facebook. Rattachez-le dans Facebook (page › Paramètres › Comptes liés › Instagram) : ALTAIR le retrouvera seul en quelques minutes.",
    );
  try {
    return await instagramProfile(conn, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
}

/** Infos de la page Facebook. null quand rien n'est relié. */
export async function getFacebookPage(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) return null;
  try {
    return await readPageInfo(conn, fetcher);
  } catch (err) {
    throw metaMessage(err);
  }
}

/**
 * Avis Facebook (v0.698, Marketing lot 3) : recommandations de la page reliée lues en direct, sans enregistrement ni
 * réponse automatique. null = page non reliée. Une permission manquante (connexion faite avant la v0.698) donne un
 * message « reliez de nouveau la page ».
 */
export async function getFacebookRecommendations(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  assertPermission(ctx, "reviews.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const conn = await activeConnection(ctx.organizationId, e.id, dbx);
  if (!conn) return null;
  try {
    const items = await readPageRatings(conn, fetcher);
    return { items, error: null as string | null, pageId: conn.pageId };
  } catch (err) {
    if (!(err instanceof MetaError)) throw err;
    const missing = /Permission Meta manquante/.test(err.message);
    return {
      items: [] as PageRecommendation[],
      error: missing
        ? "Facebook n'a pas encore autorisé la lecture des avis : reliez de nouveau la page dans Réglages › Connexions et acceptez « avis de la page »."
        : err.message,
      pageId: conn.pageId,
    };
  }
}
