/**
 * Connexion en un clic d'un compte Google (OAuth 2.0, code d'autorisation + PKCE) : le restaurant clique « Se connecter avec Google »,
 * accepte sur la page de Google, et revient connecté. Aucun mot de passe ni jeton à copier.
 * Disponible seulement quand l'application Google d'ALTAIR est déclarée sur le serveur (GOOGLE_OAUTH_CLIENT_ID / _SECRET) :
 * sans elle, l'écran l'affiche « en attente », jamais une fausse connexion.
 * La connexion n'est marquée « connectée » qu'après un appel réel réussi (identité du compte). Jetons chiffrés (secret-box).
 * Droits demandés : identité (e-mail) et gestion de la fiche d'établissement (business.manage, dont l'accès aux API doit
 * encore être accordé par Google : voir INTEGRATION_REGISTRY.md).
 * C'est l'UNIQUE connexion Google d'ALTAIR (ADR-142) : la Réputation lit les avis et, seulement si la publication automatique a été
 * activée explicitement note par note (« PUBLIER AUTOMATIQUEMENT », désactivée par défaut), publie les réponses avec ces jetons
 * (`googleAccountAccessToken`, rafraîchi et re-chiffré au besoin). Rien d'autre n'est jamais publié sur Google par cette connexion.
 * Déconnexion : publications de réponses en attente annulées, réglages de publication automatique supprimés et avis lus chez
 * Google retirés, dans la même transaction que l'effacement de l'accès (google-review-cleanup).
 * Remplacement par un autre compte Google sans déconnexion : même règle d'accès (tous les établissements) et mêmes effacements (ADR-143).
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { writeAudit } from "@/lib/services/core/audit";
import { releaseGoogleReviewData, type GoogleReviewRelease } from "@/lib/services/marketing/google-review-cleanup";
import { logged } from "@/lib/fallback";

export const GOOGLE_ACCOUNT_PROVIDER = "google_account";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_SCOPES = ["openid", "email", "profile", "https://www.googleapis.com/auth/business.manage"] as const;
/** Durée de validité d'une demande de connexion (aller-retour sur la page de Google). */
const FLOW_TTL_MS = 10 * 60_000;

/** Erreur à montrer telle quelle. `code` : « revoked » = accès retiré ou expiré chez Google (reconnexion nécessaire), « retryable » = nouvel essai plus tard. */
export class GoogleAccountError extends Error {
  constructor(
    message: string,
    readonly code: "revoked" | "retryable" | null = null,
  ) {
    super(message);
  }
}

/** Connexion Google de l'organisation : une personne ayant accès à tous les établissements peut seule la déconnecter (ADR-143). */
export const FULL_SCOPE_MESSAGE =
  "La connexion Google concerne toute l'organisation : seule une personne ayant accès à tous les établissements peut la déconnecter.";

/** Remplacer le compte Google relié met fin à l'accès de l'ancien compte : même règle que la déconnexion (ADR-143). */
export const REPLACE_SCOPE_MESSAGE =
  "Un compte Google est déjà relié pour toute l'organisation : seule une personne ayant accès à tous les établissements peut le remplacer.";

async function assertCanReplace(ctx: AccessContext, dbx: DB) {
  if (ctx.establishmentIds === null) return;
  const [row] = await dbx
    .select({ id: IC.id })
    .from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)));
  if (row) throw new GoogleAccountError(REPLACE_SCOPE_MESSAGE);
}

export type HttpFetcher = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
const defaultFetcher: HttpFetcher = async (url, init) => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000), cache: "no-store" });
  return { ok: r.ok, status: r.status, json: () => r.json() };
};

/** Configuration de l'application Google d'ALTAIR, ou la raison pour laquelle elle manque. */
export function googleOAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; clientId: string; clientSecret: string; redirectUri: string } | { ok: false; reason: string } {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim(),
    clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const base = publicAppUrl(env);
  if (!clientId || !clientSecret)
    return {
      ok: false,
      reason:
        "Application Google d'ALTAIR pas encore déclarée sur le serveur : connexion en un clic bientôt disponible.",
    };
  if (!base) return { ok: false, reason: "Adresse publique du site non configurée (APP_URL)." };
  if (!encryptionAvailable()) return { ok: false, reason: "Chiffrement des accès non configuré sur le serveur." };
  return { ok: true, clientId, clientSecret, redirectUri: `${base}/connect/oauth/google/retour` };
}

/** Adresse publique du site (même règle que le planificateur : APP_URL, sinon https://ALTAIR_DOMAIN). */
function publicAppUrl(env: NodeJS.ProcessEnv): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)) return `https://${env.ALTAIR_DOMAIN}`;
  return null;
}

const b64url = (b: Buffer) => b.toString("base64url");
export const pkceChallenge = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());

interface FlowCookie {
  s: string;
  v: string;
  o: string;
  u: string;
  exp: number;
}

/** Début de connexion : adresse de la page Google et contenu (chiffré) du cookie qui protège le retour. */
export function beginGoogleConnect(
  ctx: AccessContext,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): { url: string; cookie: string } {
  assertPermission(ctx, "connect.manage");
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new GoogleAccountError(cfg.reason);
  const state = b64url(randomBytes(24)),
    verifier = b64url(randomBytes(48));
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: "S256",
  });
  const cookie: FlowCookie = {
    s: state,
    v: verifier,
    o: ctx.organizationId,
    u: ctx.userId,
    exp: now.getTime() + FLOW_TTL_MS,
  };
  return { url: `${GOOGLE_AUTH_URL}?${q}`, cookie: seal(JSON.stringify(cookie)) };
}

function readFlow(raw: string | null | undefined): FlowCookie | null {
  if (!raw) return null;
  try {
    const f = JSON.parse(open(raw)) as FlowCookie;
    return f && typeof f.s === "string" && typeof f.v === "string" ? f : null;
  } catch {
    return null;
  }
}

const IC = schema.integrationConnections;

/** Retour de Google : vérifie la demande, échange le code, lit l'identité du compte (test réel), enregistre la connexion. */
export async function finishGoogleConnect(
  ctx: AccessContext,
  params: { code?: string | null; state?: string | null; error?: string | null },
  flowCookie: string | null | undefined,
  dbx: DB = defaultDb,
  fetcher: HttpFetcher = defaultFetcher,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ email: string; scopes: string[] }> {
  assertPermission(ctx, "connect.manage");
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new GoogleAccountError(cfg.reason);
  if (params.error)
    throw new GoogleAccountError(
      params.error === "access_denied"
        ? "Connexion annulée sur la page de Google : rien n'a été enregistré."
        : "Google a refusé la connexion : réessayez.",
    );
  const flow = readFlow(flowCookie);
  if (
    !flow ||
    flow.exp < now.getTime() ||
    !params.state ||
    flow.s !== params.state ||
    flow.o !== ctx.organizationId ||
    flow.u !== ctx.userId ||
    !params.code
  )
    throw new GoogleAccountError("Demande de connexion expirée ou invalide : relancez « Se connecter avec Google ».");
  // Remplacer un compte déjà relié revient à mettre fin à l'accès de toute l'organisation : même règle que la déconnexion (ADR-143).
  await assertCanReplace(ctx, dbx);
  const tokenRes = await fetcher(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: flow.v,
    }).toString(),
  }).catch(logged("google-account", null));
  const tok = tokenRes?.ok ? ((await tokenRes.json()) as Record<string, unknown>) : null;
  const accessToken = typeof tok?.access_token === "string" ? tok.access_token : null;
  if (!accessToken)
    throw new GoogleAccountError(
      "Google n'a pas confirmé la connexion (échange du code refusé) : relancez la connexion.",
    );
  const refreshToken = typeof tok?.refresh_token === "string" ? tok.refresh_token : null;
  const scopes = typeof tok?.scope === "string" ? tok.scope.split(/\s+/).filter(Boolean) : [];
  const expiresIn = typeof tok?.expires_in === "number" ? tok.expires_in : 3600;
  const meRes = await fetcher(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } }).catch(
    () => null,
  );
  const me = meRes?.ok ? ((await meRes.json()) as Record<string, unknown>) : null;
  const email = typeof me?.email === "string" ? me.email : null;
  if (!email || me?.email_verified === false)
    throw new GoogleAccountError("Identité du compte Google illisible : connexion non enregistrée.");
  const secret = seal(
    JSON.stringify({ accessToken, refreshToken, expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString() }),
  );
  const publicConfig = {
    connectedBy: ctx.userId,
    account: email,
    name: typeof me?.name === "string" ? me.name : null,
    scopes,
    businessProfile: scopes.includes(GOOGLE_SCOPES[3]),
    connectedAt: now.toISOString(),
    offline: !!refreshToken,
  };
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: IC.id, publicConfig: IC.publicConfig })
      .from(IC)
      .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)))
      .for("update");
    if (row && ctx.establishmentIds !== null) throw new GoogleAccountError(REPLACE_SCOPE_MESSAGE);
    const values = { status: "connected" as const, secretEnc: secret, publicConfig, lastError: null, lastSyncAt: now };
    const previous = row ? (((row.publicConfig ?? {}) as { account?: string | null }).account ?? null) : null;
    // Autre compte Google : rien de ce qui a été lu ou confirmé avec l'ancien ne passe au nouveau (nouvelle confirmation exigée).
    const released =
      row && previous?.toLowerCase() !== email.toLowerCase()
        ? await releaseGoogleReviewData(tx, ctx.organizationId, now)
        : null;
    const id = row
      ? (
          await tx
            .update(IC)
            .set(values)
            .where(and(eq(IC.id, row.id), eq(IC.organizationId, ctx.organizationId)))
            .returning({ id: IC.id })
        )[0]!.id
      : (
          await tx
            .insert(IC)
            .values({
              organizationId: ctx.organizationId,
              establishmentId: null,
              provider: GOOGLE_ACCOUNT_PROVIDER,
              ...values,
            })
            .returning({ id: IC.id })
        )[0]!.id;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "connect.google_account",
      entityType: "integration",
      entityId: id,
      before: row ? { account: previous } : null,
      after: { account: email, scopes, ...(released ? { released } : {}) },
    });
  });
  return { email, scopes };
}

/* ───────── Jetons de la connexion (lecture des avis, publication des réponses) ───────── */

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
}

/** Jetons déchiffrés d'une connexion, ou null si illisibles. */
export function readGoogleTokens(secretEnc: string | null | undefined): GoogleTokens | null {
  if (!secretEnc) return null;
  try {
    const t = JSON.parse(open(secretEnc)) as Partial<GoogleTokens>;
    return typeof t.accessToken === "string"
      ? {
          accessToken: t.accessToken,
          refreshToken: typeof t.refreshToken === "string" ? t.refreshToken : null,
          expiresAt: String(t.expiresAt ?? ""),
        }
      : null;
  } catch {
    return null;
  }
}

/** Jetons chiffrés comme à la connexion (secret-box). */
export const sealGoogleTokens = (t: GoogleTokens) => seal(JSON.stringify(t));

/**
 * Jeton d'accès Google de l'organisation (sans contrôle de droits : réservé aux services qui ont déjà vérifié permission et
 * périmètre). Encore valable (marge de 60 s) : renvoyé tel quel. Sinon rafraîchi avec le jeton de rafraîchissement, et le nouveau
 * jeton d'accès est enregistré chiffré comme à la connexion (mise à jour conditionnelle : une reconnexion entre-temps l'emporte).
 * Pas d'audit pour ce renouvellement technique (K-226). `invalid_grant` : GoogleAccountError « revoked ».
 */
export async function googleAccountAccessToken(
  organizationId: string,
  dbx: DB = defaultDb,
  fetcher: HttpFetcher = defaultFetcher,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const [row] = await dbx
    .select({ id: IC.id, secretEnc: IC.secretEnc, status: IC.status })
    .from(IC)
    .where(and(eq(IC.organizationId, organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)));
  if (!row?.secretEnc || row.status === "disabled")
    throw new GoogleAccountError("Compte Google non relié pour cette organisation.");
  const t = readGoogleTokens(row.secretEnc);
  if (!t) throw new GoogleAccountError("Accès Google illisible : reliez à nouveau le compte Google.", "revoked");
  const exp = Date.parse(t.expiresAt);
  if (Number.isFinite(exp) && exp - 60_000 > now.getTime()) return t.accessToken;
  if (!t.refreshToken)
    throw new GoogleAccountError(
      "Accès Google expiré sans accès hors ligne : reliez à nouveau le compte Google.",
      "revoked",
    );
  const cfg = googleOAuthConfig(env);
  if (!cfg.ok) throw new GoogleAccountError(cfg.reason);
  const res = await fetcher(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: t.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }).toString(),
  }).catch(logged("google-account", null));
  if (!res) throw new GoogleAccountError("Google injoignable depuis le serveur ALTAIR (réseau).", "retryable");
  const o = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!res.ok) {
    if (o.error === "invalid_grant")
      throw new GoogleAccountError("Accès Google retiré ou expiré : reliez à nouveau le compte Google.", "revoked");
    if (o.error === "invalid_client" || o.error === "unauthorized_client")
      throw new GoogleAccountError(
        "Application Google d'ALTAIR refusée par Google : vérifiez la configuration du serveur (docs/exploitation/DEPLOYMENT.md).",
      );
    throw new GoogleAccountError(
      `Google a refusé le renouvellement de l'accès (code ${res.status}).`,
      res.status >= 500 || res.status === 429 ? "retryable" : null,
    );
  }
  const accessToken = typeof o.access_token === "string" ? o.access_token : "";
  if (!accessToken) throw new GoogleAccountError("Réponse de Google sans jeton d'accès.", "retryable");
  const expiresIn = typeof o.expires_in === "number" ? o.expires_in : 3600;
  const next: GoogleTokens = {
    accessToken,
    refreshToken: typeof o.refresh_token === "string" ? o.refresh_token : t.refreshToken,
    expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
  };
  await dbx
    .update(IC)
    .set({ secretEnc: sealGoogleTokens(next) })
    .where(and(eq(IC.id, row.id), eq(IC.organizationId, organizationId), eq(IC.secretEnc, row.secretEnc)));
  return accessToken;
}

/** Déconnexion : accès révoqué chez Google (au mieux) puis effacé d'ALTAIR avec la connexion. */
export async function disconnectGoogleAccount(
  ctx: AccessContext,
  dbx: DB = defaultDb,
  fetcher: HttpFetcher = defaultFetcher,
): Promise<GoogleReviewRelease | null> {
  assertPermission(ctx, "connect.manage");
  const [row] = await dbx
    .select()
    .from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, GOOGLE_ACCOUNT_PROVIDER)));
  if (!row) return null;
  // Les avis et publications de tous les établissements dépendent de cette connexion (ADR-143).
  if (ctx.establishmentIds !== null)
    throw Object.assign(new PermissionDeniedError("establishment"), { message: FULL_SCOPE_MESSAGE });
  if (row.secretEnc) {
    try {
      const t = JSON.parse(open(row.secretEnc)) as { accessToken?: string; refreshToken?: string | null };
      const token = t.refreshToken ?? t.accessToken;
      if (token)
        await fetcher(GOOGLE_REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
        }).catch(logged("google-account", null));
    } catch {
      /* jeton illisible : effacé quand même */
    }
  }
  return dbx.transaction(async (tx) => {
    await tx.delete(IC).where(and(eq(IC.id, row.id), eq(IC.organizationId, ctx.organizationId)));
    // Réputation : publications en attente annulées, publication automatique effacée, avis lus chez Google retirés (même transaction).
    const released = await releaseGoogleReviewData(tx, ctx.organizationId, new Date());
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "connect.google_account_disconnect",
      entityType: "integration",
      entityId: row.id,
      before: { account: (row.publicConfig as { account?: string })?.account ?? null },
      after: released,
    });
    return released;
  });
}
