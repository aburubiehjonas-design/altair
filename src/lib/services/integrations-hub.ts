/**
 * Page « Intégrations » (V2 §3) : état réel de chaque application, compte relié, dernière synchronisation, test de
 * connexion et alerte quand une application se déconnecte. S'appuie sur le centre des connexions existant
 * (services/connect.ts, integration_connections, integration_sync_runs) : aucune connexion n'est simulée, une
 * application n'est « Connectée » qu'après un appel réel réussi, et aucun secret ne sort du serveur.
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { APPS, appAvailability, appState, type AppDef, type AppState, type ConnLite } from "@/lib/integrations/apps";
import { CONNECTORS } from "@/lib/integrations/registry";
import { MetaError, verifyPage, type MetaFetcher } from "@/lib/social/meta";
import { open } from "@/lib/auth/secret-box";
import { listEstablishments } from "./structure";
import { requireEstablishment } from "./scope";
import { writeAudit } from "./audit";
import { alertConnectionLost } from "./connection-alerts";
import { organizationIsShowcase, DISCONNECTABLE_PROVIDERS, disconnectConnector } from "./connect";
import { PENNYLANE_PROVIDER, testPennylane } from "./pennylane";
import { MAIL_PROVIDER, testMail } from "./mail";
import { GOOGLE_ACCOUNT_PROVIDER, GOOGLE_USERINFO_URL, GoogleAccountError, googleAccountAccessToken, type HttpFetcher } from "./google-account";
import type { Fetcher } from "@/lib/pennylane/client";

export class IntegrationError extends Error {}
export { alertConnectionLost };

const IC = schema.integrationConnections;
type Row = typeof IC.$inferSelect;

/** Applications dont la connexion peut être testée depuis la page (appel réel chez l'éditeur). */
export const TESTABLE_PROVIDERS = [PENNYLANE_PROVIDER, MAIL_PROVIDER, GOOGLE_ACCOUNT_PROVIDER, "meta"] as const;
const isTestable = (p: string) => (TESTABLE_PROVIDERS as readonly string[]).includes(p);
/** Une sonde muette depuis plus de 2 heures est signalée (le relevé manuel reste possible). */
export const SENSOR_SILENCE_HOURS = 2;

export interface AppCard {
  app: AppDef;
  state: AppState;
  /** Compte relié tel que l'éditeur l'a renvoyé (adresse, société, page). Jamais un secret. */
  account: string | null;
  lastSyncAt: Date | null;
  /** Message d'erreur en français, s'il y en a un. */
  error: string | null;
  /** Détail par établissement pour une connexion propre à chaque restaurant. */
  establishments: { id: string; name: string; state: AppState; account: string | null }[];
  canConnect: boolean;
  canConfigure: boolean;
  canDisconnect: boolean;
  canTest: boolean;
  /** Paramètres avancés (fiche technique, historique, données lues). */
  advancedHref: string | null;
  /** Mode de secours quand la connexion directe n'existe pas encore. */
  fallback: { label: string; href: string } | null;
}

const cfgOf = (r: Row | undefined) => (r?.publicConfig ?? {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Compte affiché pour une connexion (adresse Gmail, société Pennylane, page Facebook, compte Instagram, compte Google). */
export function accountLabel(appKey: string, provider: string, cfg: Record<string, unknown>): string | null {
  if (provider === PENNYLANE_PROVIDER) return str(cfg.companyName);
  if (provider === MAIL_PROVIDER) return str(cfg.address);
  if (provider === GOOGLE_ACCOUNT_PROVIDER) return str(cfg.account);
  if (provider === "meta") {
    if (appKey === "instagram") return str(cfg.igUsername) ? `@${str(cfg.igUsername)}` : null;
    return str(cfg.pageName);
  }
  return null;
}

const lite = (r: Row): ConnLite => ({ status: r.status, hasSecret: !!r.secretEnc, lastError: r.lastError });

export async function integrationHub(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.view");
  const org = ctx.organizationId;
  const scope = ctx.establishmentIds === null ? undefined
    : or(isNull(IC.establishmentId), ctx.establishmentIds.length ? inArray(IC.establishmentId, [...ctx.establishmentIds]) : sql`false`);
  const estScope = <T extends { establishmentId: string | null }>(rows: T[]) =>
    rows.filter((r) => r.establishmentId === null ? true : ctx.establishmentIds === null || ctx.establishmentIds.includes(r.establishmentId));
  const [rows, ests, boxes, sensors, publicSources, demo] = await Promise.all([
    dbx.select().from(IC).where(and(eq(IC.organizationId, org), scope)),
    listEstablishments(ctx, dbx),
    dbx.select({ email: schema.mailAccounts.email, status: schema.mailAccounts.status, lastError: schema.mailAccounts.lastError, lastSyncAt: schema.mailAccounts.lastSyncAt, establishmentId: schema.mailAccounts.establishmentId })
      .from(schema.mailAccounts).where(eq(schema.mailAccounts.organizationId, org)),
    dbx.select({ establishmentId: schema.temperatureSensors.establishmentId, lastSeenAt: schema.temperatureSensors.lastSeenAt })
      .from(schema.temperatureSensors).where(and(eq(schema.temperatureSensors.organizationId, org), isNull(schema.temperatureSensors.archivedAt))),
    dbx.select().from(schema.contextSources),
    organizationIsShowcase(org, dbx),
  ]);
  const estName = new Map(ests.map((r) => [r.e.id, r.e.name]));
  const manage = hasPermission(ctx, "connect.manage");
  const sales = await dbx.select({ id: schema.salesImportBatches.id }).from(schema.salesImportBatches)
    .where(and(eq(schema.salesImportBatches.organizationId, org), eq(schema.salesImportBatches.status, "completed"))).limit(1);

  const cards: AppCard[] = APPS.map((app) => {
    const def = CONNECTORS.find((c) => c.provider === app.provider) ?? null;
    const mine = rows.filter((r) => r.provider === app.provider);
    let conns: ConnLite[] = mine.map(lite);
    let lastSyncAt: Date | null = mine.map((r) => r.lastSyncAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    let account: string | null = null;
    let error: string | null = mine.find((r) => r.secretEnc && r.lastError)?.lastError ?? null;
    let publicOk: boolean | null = null;
    let establishments: AppCard["establishments"] = [];

    if (app.key === "instagram") conns = mine.filter((r) => str(cfgOf(r).igUserId) || !r.secretEnc || r.status !== "connected").map(lite);
    if (app.key === "gmail_inbox") {
      const b = estScope(boxes);
      conns = b.map((x) => ({ status: x.status === "connected" ? "connected" : "error", hasSecret: true, lastError: x.status === "connected" ? null : x.lastError ?? "Boîte à relier à nouveau." }));
      lastSyncAt = b.map((x) => x.lastSyncAt).filter((d): d is Date => !!d).sort((a, c) => c.getTime() - a.getTime())[0] ?? null;
      account = b.length ? b.map((x) => x.email).join(", ") : null;
      error = b.find((x) => x.status !== "connected")?.lastError ?? (b.some((x) => x.status !== "connected") ? "Boîte à relier à nouveau." : null);
    }
    if (app.key === "sondes") {
      const s = estScope(sensors);
      const silent = s.filter((x) => !x.lastSeenAt || now.getTime() - x.lastSeenAt.getTime() > SENSOR_SILENCE_HOURS * 3_600_000);
      conns = s.map((x) => ({ status: !x.lastSeenAt ? "pending_verification" : silent.includes(x) ? "error" : "connected", hasSecret: true, lastError: x.lastSeenAt && silent.includes(x) ? "silence" : null }));
      lastSyncAt = s.map((x) => x.lastSeenAt).filter((d): d is Date => !!d).sort((a, c) => c.getTime() - a.getTime())[0] ?? null;
      account = s.length ? `${s.length} sonde${s.length > 1 ? "s" : ""}` : null;
      const quiet = silent.filter((x) => x.lastSeenAt).length;
      error = quiet ? `${quiet} sonde${quiet > 1 ? "s" : ""} sans relevé depuis plus de ${SENSOR_SILENCE_HOURS} h : relevez la température à la main.` : null;
    }
    if (app.mode === "public") {
      const src = app.provider === "meteo_france_public" ? publicSources.find((p) => p.source === "meteo_france") : null;
      if (src) { publicOk = src.lastError && (!src.lastSuccessAt || (src.lastAttemptAt && src.lastAttemptAt > src.lastSuccessAt)) ? false : src.lastSuccessAt ? true : null; lastSyncAt = src.lastSuccessAt; error = publicOk === false ? src.lastError : null; }
    }
    if (!account && app.key !== "gmail_inbox" && app.key !== "sondes") {
      const ok = mine.filter((r) => r.secretEnc && r.status !== "disabled").map((r) => accountLabel(app.key, app.provider, cfgOf(r))).filter((x): x is string => !!x);
      account = ok.length ? [...new Set(ok)].join(", ") : null;
    }
    if (app.perEstablishment) {
      establishments = ests.map(({ e }) => {
        const r = mine.find((x) => x.establishmentId === e.id);
        const c = r ? (app.key === "instagram" && !str(cfgOf(r).igUserId) && r.status === "connected" ? [] : [lite(r)]) : [];
        return { id: e.id, name: e.name, state: appState(app.mode, c, { connectable: !!app.connectHref }), account: r?.secretEnc ? accountLabel(app.key, app.provider, cfgOf(r)) : null };
      });
    }

    const connectable = !!app.connectHref && (app.mode === "token" || app.mode === "oauth");
    let state = appState(app.mode, conns, { connectable, publicOk });
    // Caisse : en attendant l'accès de l'éditeur, les ventes arrivent déjà par l'export importé.
    const fallbackLive = app.section === "caisse" && sales.length > 0;
    if (demo) { state = app.mode === "public" ? "active" : "connected"; account = account ?? "Démonstration"; lastSyncAt = new Date(now.getTime() - 12 * 60_000); error = null; establishments = establishments.map((x) => ({ ...x, state: "connected" })); }
    const live = conns.some((c) => c.hasSecret);
    const disconnectable = (DISCONNECTABLE_PROVIDERS as readonly string[]).includes(app.provider) || app.provider === "meta";
    return {
      app, state, account, lastSyncAt, error, establishments,
      canConnect: !demo && manage && connectable && (state === "available" || state === "error" || !!app.perEstablishment),
      canConfigure: !!app.configureHref,
      canDisconnect: !demo && manage && live && disconnectable && !app.perEstablishment && app.key !== "gmail_inbox",
      canTest: !demo && manage && live && isTestable(app.provider),
      advancedHref: def ? `/connect/${def.provider}` : null,
      fallback: !live && def?.fallbackHref && def.fallback ? { label: fallbackLive ? "Ventes reçues par export de caisse" : def.fallback, href: def.fallbackHref } : null,
    };
  });

  return {
    cards, demo,
    summary: {
      connected: cards.filter((c) => c.state === "connected" || c.state === "active").length,
      toFix: cards.filter((c) => c.state === "error").length,
      total: cards.length,
    },
    availability: Object.fromEntries(APPS.map((a) => [a.key, appAvailability(a)])),
  };
}

/* ──────────────── Test de connexion ──────────────── */

export interface TestDeps { pennylane?: Fetcher; google?: HttpFetcher; meta?: MetaFetcher; now?: Date }

/**
 * Test réel d'une connexion (appel chez l'éditeur). Le résultat est écrit dans l'historique des synchronisations
 * (compteur « test ») et, en cas d'échec, les responsables sont prévenus une fois par panne.
 */
export async function testIntegration(ctx: AccessContext, provider: string, establishmentId: string | null, dbx: DB = defaultDb, deps: TestDeps = {}): Promise<{ ok: boolean; message: string }> {
  assertPermission(ctx, "connect.manage");
  if (!isTestable(provider)) throw new IntegrationError("Ce service ne se teste pas depuis ALTAIR.");
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  if ((provider === PENNYLANE_PROVIDER || provider === "meta") && !establishmentId) throw new IntegrationError("Choisissez l'établissement à tester.");
  const [before] = await dbx.select().from(IC).where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, provider),
    establishmentId ? eq(IC.establishmentId, establishmentId) : isNull(IC.establishmentId)));
  if (!before?.secretEnc) throw new IntegrationError("Aucun accès enregistré : connectez d'abord ce service.");
  const startedAt = deps.now ?? new Date();
  let ok: boolean, message: string;
  if (provider === PENNYLANE_PROVIDER) {
    const r = await testPennylane(ctx, establishmentId!, dbx, deps.pennylane);
    ok = r.ok; message = r.ok ? `Pennylane répond${r.companyName ? ` : société ${r.companyName}` : ""}.` : r.error ?? "Échec du test.";
  } else if (provider === MAIL_PROVIDER) {
    const r = await testMail(ctx, dbx);
    ok = r.ok; message = r.ok ? "Gmail accepte l'envoi : un e-mail de test vient de partir vers votre propre adresse." : r.error ?? "Échec du test.";
  } else if (provider === GOOGLE_ACCOUNT_PROVIDER) {
    ({ ok, message } = await testGoogle(ctx, before, dbx, deps.google, startedAt));
  } else {
    ({ ok, message } = await testMeta(ctx, before, dbx, deps.meta));
  }
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.integrationSyncRuns).values({ organizationId: ctx.organizationId, establishmentId, provider, trigger: "manual", outcome: ok ? "success" : "error",
      startedAt, finishedAt: new Date(), userId: ctx.userId, counts: { test: ok ? 1 : 0 }, errors: ok ? {} : { test: message.slice(0, 300) } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "integration.test", entityType: "integration", entityId: before.id, after: { provider, establishmentId, ok } });
    if (!ok) await alertConnectionLost(tx, { ...before, status: before.status }, message);
  });
  return { ok, message };
}

async function testGoogle(ctx: AccessContext, row: Row, dbx: DB, fetcher: HttpFetcher | undefined, now: Date): Promise<{ ok: boolean; message: string }> {
  if (ctx.establishmentIds !== null) throw new IntegrationError("La connexion Google concerne toute l'organisation : seule une personne ayant accès à tous les établissements peut la tester.");
  try {
    // Renouvelle le jeton d'accès si besoin (jeton de rafraîchissement), puis lit le profil du compte relié.
    const token = await googleAccountAccessToken(ctx.organizationId, dbx, fetcher, now);
    const f = fetcher ?? (async (url, init) => { const r = await fetch(url, init); return { ok: r.ok, status: r.status, json: () => r.json() }; });
    const res = await f(GOOGLE_USERINFO_URL, { method: "GET", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    if (!res) throw new GoogleAccountError("Google injoignable depuis le serveur ALTAIR (réseau).", "retryable");
    if (!res.ok) throw new GoogleAccountError(`Google a refusé la lecture du compte (code ${res.status}) : reliez à nouveau le compte Google.`);
    const me = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const email = str(me.email);
    await dbx.update(IC).set({ status: "connected", lastError: null, lastSyncAt: now, ...(email ? { publicConfig: { ...cfgOf(row), account: email } } : {}) }).where(eq(IC.id, row.id));
    return { ok: true, message: `Google répond${email ? ` : compte ${email}` : ""}.` };
  } catch (e) {
    const message = e instanceof GoogleAccountError ? e.message : "Erreur technique pendant le test Google.";
    if (!(e instanceof GoogleAccountError)) console.error("[intégrations] test Google", e);
    await dbx.update(IC).set({ status: "error", lastError: message }).where(eq(IC.id, row.id));
    return { ok: false, message };
  }
}

async function testMeta(ctx: AccessContext, row: Row, dbx: DB, fetcher: MetaFetcher | undefined): Promise<{ ok: boolean; message: string }> {
  const cfg = cfgOf(row);
  const pageId = str(cfg.pageId);
  try {
    if (!pageId) throw new MetaError("Page Facebook inconnue : enregistrez à nouveau le jeton de page.");
    const v = await verifyPage(open(row.secretEnc!), pageId, fetcher);
    await dbx.update(IC).set({ status: "connected", lastError: null, lastSyncAt: new Date(), publicConfig: { ...cfg, pageName: v.pageName, igUserId: v.igUserId, igUsername: v.igUsername } }).where(eq(IC.id, row.id));
    return { ok: true, message: `Meta répond : page ${v.pageName}${v.igUsername ? `, Instagram @${v.igUsername}` : ", aucun compte Instagram relié à la page"}.` };
  } catch (e) {
    const message = e instanceof MetaError ? e.message : "Erreur technique pendant le test Meta.";
    if (!(e instanceof MetaError)) console.error("[intégrations] test Meta", e);
    await dbx.update(IC).set({ status: "error", lastError: message }).where(eq(IC.id, row.id));
    return { ok: false, message };
  }
}

/* ──────────────── Déconnexion depuis la carte ──────────────── */

/** Déconnecte une application depuis sa carte (accès effacé ; rien n'est supprimé chez l'éditeur). */
export async function disconnectApp(ctx: AccessContext, provider: string, establishmentId: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  if (provider === "meta") {
    if (!establishmentId) throw new IntegrationError("Choisissez l'établissement à déconnecter.");
    const { disconnectMeta } = await import("./social");
    await disconnectMeta(ctx, establishmentId, dbx);
    return { recordsDeleted: 0, historyDeleted: 0 };
  }
  return disconnectConnector(ctx, provider, establishmentId, dbx);
}
