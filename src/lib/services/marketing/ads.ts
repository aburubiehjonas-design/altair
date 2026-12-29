/**
 * Publicité en lecture (v0.639, audit Marketing lot 6, MKX-06 publicité). ALTAIR LIT les dépenses et résultats des
 * publicités, compare au budget mensuel PRÉVU et prévient à 80 % et 100 %. Il ne crée, ne modifie, ne met en pause
 * ni ne paie aucune publicité : seule l'autorisation Meta `ads_read` est demandée, et seuls des GET partent.
 * Google Ads : pas d'accès (l'API Google Ads demande un niveau d'accès « Explorer » puis « Basic » au projet Google Cloud,
 * avec vérification de la marque) : affiché « Non relié », jamais simulé.
 */
import { connexionInchangee, connexionTenue } from "@/lib/services/core/sync-journal";
import { randomBytes } from "node:crypto";
import { and, asc, eq, gte, isNotNull, lte, notInArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open, seal } from "@/lib/auth/secret-box";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { arreterConnexion } from "@/lib/services/marketing/connexion-arretee";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { Money } from "@/lib/finance/money";
import { parseEuro } from "@/lib/ops/service";
import {
  MetaError,
  exchangeMetaCode,
  listMetaAdAccounts,
  metaAdsLoginUrl,
  readMetaAdDays,
  type MetaAdAccount,
  type MetaFetcher,
} from "@/lib/social/meta";
import {
  META_FLOW_TTL_MS,
  readMetaFlow,
  requireMetaApp,
  type MetaFlow,
} from "@/lib/services/marketing/social-connexion";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { DomainError } from "@/lib/errors";
import { todayParis } from "@/lib/web/scope";

export const META_ADS_PROVIDER = "meta_ads";
export const ADS_BACK = "/marketing-aujourdhui/publicite";
/** Titre repris par `notification-settle.ts` : réglée quand la lecture remarche, pas quand le budget redevient bon. */
const ADS_STOPPED = "Publicité Meta : lecture arrêtée";
/** Relecture des dépenses au plus toutes les 6 heures (Meta recalcule les chiffres de la veille pendant 1 à 2 jours). */
export const ADS_SYNC_INTERVAL_MS = 6 * 3_600_000;
/** Jeton utilisateur Meta longue durée : environ 60 jours ; ALTAIR prévient 7 jours avant. */
const TOKEN_DAYS = 60;
const bientotFini = (cfg: AdsConfig, now: Date) =>
  !!cfg.tokenExpiresAt && Date.parse(cfg.tokenExpiresAt) - now.getTime() < 7 * 86_400_000;
const IC = schema.integrationConnections,
  B = schema.adBudgets,
  D = schema.adSpendDays;

export class AdsError extends DomainError {}

type AdsConfig = {
  accounts?: MetaAdAccount[];
  accountId?: string | null;
  accountName?: string | null;
  currency?: string | null;
  tokenExpiresAt?: string | null;
  connectedBy?: string | null;
  /** Dernière alerte de budget envoyée : une par mois, par budget et par palier (C16-116). */
  budgetAlert?: { month: string; budget: string; level: AdsLevel } | null;
};

async function adsRow(organizationId: string, establishmentId: string, dbx: DB) {
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.provider, META_ADS_PROVIDER),
        eq(IC.establishmentId, establishmentId),
      ),
    );
  return c ?? null;
}

/** « Relier la publicité Meta (lecture) » : même fenêtre Facebook et même adresse de retour, autorisation ads_read seule. */
export async function beginMetaAdsConnect(
  ctx: AccessContext,
  establishmentId: string,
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
    b: ADS_BACK,
    exp: now.getTime() + META_FLOW_TTL_MS,
    p: "ads",
  };
  return { url: metaAdsLoginUrl(app.appId, app.redirectUri, flow.s), cookie: seal(JSON.stringify(flow)) };
}

/** Le cookie de connexion Meta concerne-t-il la publicité ? (l'adresse de retour est commune). */
export const isAdsFlow = (cookie: string | null | undefined) => readMetaFlow(cookie)?.p === "ads";

/**
 * Retour de Facebook : jeton (chiffré), comptes publicitaires lus chez Meta ; un seul compte : choisi d'emblée. Accès arrêté ou
 * bientôt fini (tous les deux mois) : le compte déjà choisi le reste, comme pour les pages (`pageEvidente`). Avant (C04-420),
 * il fallait le choisir de nouveau et, sans ce geste, plus rien n'était lu.
 */
export async function finishMetaAdsConnect(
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
  if (params.error)
    throw new SocialError(
      params.error === "access_denied"
        ? "Connexion annulée sur Facebook : rien n'a été enregistré."
        : "Facebook a refusé la connexion.",
    );
  if (
    !flow ||
    flow.p !== "ads" ||
    flow.exp < now.getTime() ||
    flow.s !== params.state ||
    flow.o !== ctx.organizationId ||
    flow.u !== ctx.userId ||
    !params.code
  )
    throw new SocialError("Demande de connexion expirée ou invalide : relancez « Relier la publicité Meta ».");
  const e = await requireEstablishment(ctx, flow.e, dbx);
  let token: string, accounts: MetaAdAccount[];
  try {
    token = await exchangeMetaCode(app, params.code, fetcher);
    accounts = await listMetaAdAccounts(token, fetcher);
  } catch (err) {
    if (err instanceof MetaError) throw new SocialError(err.message);
    throw err;
  }
  if (!accounts.length)
    throw new SocialError("Aucun compte publicitaire visible avec cet accès Facebook : rien n'a été enregistré.");
  const ancienne = await adsRow(ctx.organizationId, e.id, dbx);
  const avant = (ancienne?.publicConfig ?? {}) as AdsConfig;
  const reprise = ancienne?.status === "error" || bientotFini(avant, now);
  const only =
    accounts.length === 1
      ? accounts[0]!
      : (reprise && avant.accountId && accounts.find((a) => a.id === avant.accountId)) || null;
  const cfg: AdsConfig = {
    // Même compte : l'alerte de budget déjà donnée ce mois-ci ne repart pas.
    ...(only && only.id === avant.accountId && avant.budgetAlert ? { budgetAlert: avant.budgetAlert } : {}),
    accounts,
    accountId: only?.id ?? null,
    accountName: only?.name ?? null,
    currency: only?.currency ?? null,
    tokenExpiresAt: new Date(now.getTime() + TOKEN_DAYS * 86_400_000).toISOString(),
    connectedBy: ctx.userId,
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id })
      .from(IC)
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.provider, META_ADS_PROVIDER),
          eq(IC.establishmentId, e.id),
        ),
      )
      .for("update");
    const values = {
      status: "connected" as const,
      secretEnc: seal(token),
      publicConfig: cfg,
      lastError: null,
      lastSyncAt: null,
      consecutiveFailures: 0,
    };
    if (row) await tx.update(IC).set(values).where(eq(IC.id, row.id));
    else
      await tx
        .insert(IC)
        .values({ organizationId: ctx.organizationId, establishmentId: e.id, provider: META_ADS_PROVIDER, ...values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ads.meta_connect",
      entityType: "integration",
      entityId: e.id,
      after: { accounts: accounts.length, accountId: cfg.accountId, scope: "ads_read" },
    });
  });
  return { back: `${ADS_BACK}?e=${e.id}`, linked: only?.name ?? null };
}

/** Choisir le compte publicitaire parmi ceux rendus par Meta. */
export async function chooseMetaAdAccount(
  ctx: AccessContext,
  establishmentId: string,
  accountId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "connect.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const row = await adsRow(ctx.organizationId, e.id, dbx);
  const cfg = (row?.publicConfig ?? {}) as AdsConfig;
  const a = cfg.accounts?.find((x) => x.id === accountId);
  if (!row || !a) throw new AdsError("Compte publicitaire introuvable : reliez de nouveau la publicité Meta.");
  // Publicité reliée de nouveau entre l'affichage et le choix (C12-053) : la nouvelle liaison n'est pas écrasée.
  await dbx.transaction(async (tx) => {
    const [fait] = await tx
      .update(IC)
      .set({
        publicConfig: { ...cfg, accountId: a.id, accountName: a.name, currency: a.currency },
        lastSyncAt: null,
        consecutiveFailures: 0,
      })
      .where(connexionInchangee(row))
      .returning({ id: IC.id });
    if (!fait)
      throw new AdsError("La publicité Meta vient d'être reliée de nouveau : rechargez la page et choisissez.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ads.meta_account",
      entityType: "integration",
      entityId: e.id,
      after: { accountId: a.id },
    });
  });
}

/** Retirer l'accès : jeton effacé, dépenses déjà lues gardées (elles restent vraies). */
export async function disconnectMetaAds(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const row = await adsRow(ctx.organizationId, e.id, dbx);
  if (!row) return;
  await dbx.transaction(async (tx) => {
    await tx.delete(IC).where(eq(IC.id, row.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ads.meta_disconnect",
      entityType: "integration",
      entityId: e.id,
      after: {},
    });
  });
}

/** Budget mensuel PRÉVU (vide = pas de budget). ALTAIR ne s'en sert que pour comparer et prévenir. */
export async function setAdBudget(
  ctx: AccessContext,
  establishmentId: string,
  platform: "meta" | "google",
  amount: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  let v: string | null;
  try {
    v = parseEuro(amount, "Budget mensuel");
  } catch (err) {
    throw new AdsError((err as Error).message);
  }
  if (v !== null && Money.of(v).isZero()) v = null;
  await dbx.transaction(async (tx) => {
    if (v === null) await tx.delete(B).where(and(eq(B.establishmentId, e.id), eq(B.platform, platform)));
    else
      await tx
        .insert(B)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: e.id,
          platform,
          monthlyBudget: v,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [B.establishmentId, B.platform],
          set: { monthlyBudget: v, updatedBy: ctx.userId, updatedAt: new Date() },
        });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "ads.budget",
      entityType: "establishment",
      entityId: e.id,
      after: { platform, monthlyBudget: v },
    });
  });
}

/** Premier jour du mois précédent (relu pour les corrections tardives de Meta) → aujourd'hui. */
export function adsReadRange(today: string): { since: string; until: string } {
  let y = Number(today.slice(0, 4)),
    m = Number(today.slice(5, 7)) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return { since: `${y}-${String(m).padStart(2, "0")}-01`, until: today };
}

/** Planificateur : relit les dépenses Meta de chaque compte choisi (au plus toutes les 6 h). Jamais de démonstration. */
export async function syncAdSpend(today: string, now = new Date(), dbx: DB = defaultDb, fetcher?: MetaFetcher) {
  const out = { read: 0, failed: 0 };
  const rows = await dbx
    .select({ c: IC })
    .from(IC)
    .innerJoin(schema.organizations, eq(schema.organizations.id, IC.organizationId))
    .where(
      and(
        eq(IC.provider, META_ADS_PROVIDER),
        eq(IC.status, "connected"),
        isNotNull(IC.secretEnc),
        isNotNull(IC.establishmentId),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(IC.organizationId),
      ),
    );
  for (const { c } of rows) {
    const cfg = (c.publicConfig ?? {}) as AdsConfig;
    if (!cfg.accountId) continue;
    if (c.lastSyncAt && now.getTime() - c.lastSyncAt.getTime() < ADS_SYNC_INTERVAL_MS) continue;
    const { since, until } = adsReadRange(today);
    // Autre compte choisi pendant la lecture (C12-054) : l'erreur de l'ancien ne retarde pas le nouveau.
    const memeCompte = sql`${IC.publicConfig}->>'accountId' = ${cfg.accountId}`;
    const arreter = (lastError: string) =>
      arreterConnexion(dbx, c, {
        lastError,
        lastSyncAt: now,
        si: memeCompte,
        kind: "publicite_budget",
        title: ADS_STOPPED,
        body: "ALTAIR ne lit plus les dépenses de vos publicités et ne surveille plus votre budget. Les publicités continuent chez Meta. Reliez le compte de nouveau.",
        href: `${ADS_BACK}?e=${c.establishmentId}`,
        action: "ads.sync_stopped",
      });
    let token: string;
    try {
      token = open(c.secretEnc!);
    } catch {
      // Clé de chiffrement changée ou accès abîmé : relu toutes les 6 h, il échouait sans fin comme une panne passagère.
      out.failed++;
      await arreter("Accès Meta illisible sur le serveur : reliez de nouveau la publicité.");
      continue;
    }
    try {
      const days = await readMetaAdDays(token, cfg.accountId, since, until, fetcher);
      const kept = await dbx.transaction(async (tx) => {
        // Compte retiré ou remplacé pendant la lecture (C12-050) : les dépenses de l'ancien ne vont pas dans le nouveau.
        const live = await connexionTenue(tx, c);
        if (!live || (live.publicConfig as AdsConfig | null)?.accountId !== cfg.accountId) return false;
        // Meta ne rend que les jours où une publicité a tourné : un jour gardé qu'il ne rend plus (autre compte choisi,
        // dépense annulée) s'ajouterait à tort au total du mois.
        await tx.delete(D).where(
          and(
            eq(D.organizationId, c.organizationId),
            eq(D.establishmentId, c.establishmentId!),
            eq(D.platform, "meta"),
            gte(D.day, since),
            lte(D.day, until),
            days.length
              ? notInArray(
                  D.day,
                  days.map((d) => d.day),
                )
              : undefined,
          ),
        );
        for (const d of days)
          await tx
            .insert(D)
            .values({
              organizationId: c.organizationId,
              establishmentId: c.establishmentId!,
              platform: "meta",
              day: d.day,
              spend: d.spend,
              currency: cfg.currency ?? "EUR",
              impressions: d.impressions,
              clicks: d.clicks,
              reach: d.reach,
              readAt: now,
            })
            .onConflictDoUpdate({
              target: [D.establishmentId, D.platform, D.day],
              set: {
                spend: d.spend,
                currency: cfg.currency ?? "EUR",
                impressions: d.impressions,
                clicks: d.clicks,
                reach: d.reach,
                readAt: now,
              },
            });
        await tx.update(IC).set({ lastSyncAt: now, lastError: null, consecutiveFailures: 0 }).where(eq(IC.id, c.id));
        return true;
      });
      if (kept) {
        out.read++;
        // Alerte en échec : la lecture, elle, a réussi et ne doit pas passer en erreur.
        await alertBudget(c, today, dbx).catch((e) => console.error("[publicités] alerte de budget", c.id, e));
      }
    } catch (err) {
      out.failed++;
      if (!(err instanceof MetaError)) console.error("[publicités] lecture", err);
      const msg = err instanceof MetaError ? err.message : "Lecture impossible pour le moment.";
      if (err instanceof MetaError && !err.retryable) await arreter(msg);
      else
        await dbx
          .update(IC)
          // Compté (C04-415) : au troisième échec de suite, l'accueil le dit (`brokenConnections`).
          .set({ lastError: msg, lastSyncAt: now, consecutiveFailures: sql`${IC.consecutiveFailures} + 1` })
          .where(and(connexionInchangee(c), memeCompte));
    }
  }
  return out;
}

/** Après chaque lecture : 80 % puis 100 % du budget prévu, une fois chacun (C16-116). Sans montant : le texte s'affiche sur un téléphone verrouillé. */
async function alertBudget(
  c: { id: string; organizationId: string; establishmentId: string | null },
  today: string,
  dbx: DB,
) {
  const est = c.establishmentId!;
  const month = today.slice(0, 7);
  const href = `${ADS_BACK}?e=${est}`;
  await dbx.transaction(async (tx) => {
    const [row] = await tx.select().from(IC).where(eq(IC.id, c.id)).for("update");
    if (!row) return;
    const [b] = await tx
      .select({ v: B.monthlyBudget })
      .from(B)
      .where(and(eq(B.establishmentId, est), eq(B.platform, "meta")));
    const days = await tx
      .select({ spend: D.spend, currency: D.currency })
      .from(D)
      .where(and(eq(D.establishmentId, est), eq(D.platform, "meta"), gte(D.day, `${month}-01`), lte(D.day, today)));
    const level =
      b?.v && days.length && days.every((d) => d.currency === "EUR")
        ? budgetLevel(Money.sum(days.map((d) => Money.of(d.spend))), Money.of(b.v))
        : "ok";
    // Budget relevé ou retiré, mois nouveau : l'alerte précédente ne vaut plus.
    if (level === "ok") {
      await settleNotifications(tx, c.organizationId, { kinds: ["publicite_budget"], href });
      return;
    }
    const last = (row.publicConfig as AdsConfig | null)?.budgetAlert;
    if (last?.month === month && last.budget === b!.v && (last.level === level || last.level === "depasse")) return;
    const users = await membersWith(tx, c.organizationId, "marketing.manage", est);
    await settleNotifications(tx, c.organizationId, { kinds: ["publicite_budget"], href });
    const r = await dispatchNotification(tx, c.organizationId, users, {
      category: "publicite",
      kind: "publicite_budget",
      title:
        level === "depasse"
          ? "Publicité Meta : budget du mois atteint ou dépassé"
          : "Publicité Meta : au moins 80 % du budget dépensés",
      body: "ALTAIR n'arrête pas vos publicités : pour les réduire ou les mettre en pause, passez par Meta.",
      href,
      establishmentId: est,
    });
    // Sujet coupé par tous (C16-127) : rien n'est noté, l'alerte partira s'il est rallumé dans le mois.
    if (!reachedSomeone(r)) return;
    await tx
      .update(IC)
      .set({
        publicConfig: sql`${IC.publicConfig} || ${JSON.stringify({ budgetAlert: { month, budget: b!.v, level } })}::jsonb`,
      })
      .where(eq(IC.id, c.id));
  });
}

export type AdsLevel = "ok" | "attention" | "depasse";
/** Niveau d'alerte d'après la dépense du mois et le budget prévu (même devise seulement). */
export function budgetLevel(spend: Money, budget: Money): AdsLevel {
  if (spend.compare(budget) >= 0) return "depasse";
  return spend.mul("100").compare(budget.mul("80")) >= 0 ? "attention" : "ok";
}

/** Vue de la page Publicité et des alertes d'Aujourd'hui. */
export async function adsOverview(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const row = await adsRow(ctx.organizationId, e.id, dbx);
  const cfg = (row?.publicConfig ?? {}) as AdsConfig;
  const month = today.slice(0, 7);
  const [budgets, days] = await Promise.all([
    dbx
      .select()
      .from(B)
      .where(and(eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, e.id))),
    dbx
      .select()
      .from(D)
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.establishmentId, e.id),
          eq(D.platform, "meta"),
          gte(D.day, `${month}-01`),
          lte(D.day, today),
        ),
      )
      .orderBy(asc(D.day)),
  ]);
  const budgetOf = (p: string) => budgets.find((b) => b.platform === p)?.monthlyBudget ?? null;
  // Compte lu ce mois-ci sans aucun jour rendu : aucune publicité n'a tourné, la dépense est un vrai zéro.
  const readEmpty =
    !days.length &&
    row?.status === "connected" &&
    !!cfg.accountId &&
    !row.lastError &&
    !!row.lastSyncAt &&
    todayParis(row.lastSyncAt) >= `${month}-01`;
  const currencies = readEmpty ? [cfg.currency ?? "EUR"] : [...new Set(days.map((d) => d.currency))];
  const read = days.length > 0;
  const spend = read ? Money.sum(days.map((d) => Money.of(d.spend))) : readEmpty ? Money.zero() : null;
  const mb = budgetOf("meta");
  const comparable = spend !== null && mb !== null && currencies.length === 1 && currencies[0] === "EUR";
  return {
    meta: {
      state: !row ? "absent" : row.status !== "connected" ? "erreur" : cfg.accountId ? "relie" : "choisir",
      accountName: cfg.accountName ?? null,
      accounts: !cfg.accountId ? (cfg.accounts ?? []).map((a) => ({ id: a.id, name: a.name })) : [],
      lastError: row?.lastError ?? null,
      lastReadAt: read
        ? days.reduce((m, d) => (d.readAt > m ? d.readAt : m), days[0]!.readAt)
        : readEmpty
          ? row!.lastSyncAt
          : null,
      tokenSoon: bientotFini(cfg, now),
      spend,
      currency: currencies.length === 1 ? currencies[0]! : currencies.length ? "plusieurs" : null,
      impressions: days.reduce((n, d) => n + d.impressions, 0),
      clicks: days.reduce((n, d) => n + d.clicks, 0),
      days: days.map((d) => ({ day: d.day, spend: d.spend })),
      budget: mb,
      /** Dépensé exactement le budget : « atteint », pas « dépassé ». */
      reached: comparable && spend!.compare(Money.of(mb!)) === 0,
      level: comparable ? budgetLevel(spend!, Money.of(mb!)) : null,
    },
    google: {
      state: "non_relie" as const,
      reason:
        "ALTAIR ne lit pas encore Google Ads : Google doit d'abord donner son accord. Vos dépenses se voient dans votre compte Google Ads.",
      budget: budgetOf("google"),
    },
  };
}
