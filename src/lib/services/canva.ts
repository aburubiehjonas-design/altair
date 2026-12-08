/**
 * Canva (module Marketing, v0.279) : chaque établissement relie SON compte Canva (gratuit possible), en un clic (OAuth 2.0,
 * code d'autorisation + PKCE). Jamais de compte partagé. Depuis Ma carte et Affichage :
 * - ouvrir une carte ou une affiche d'ALTAIR dans Canva (le PDF est importé chez Canva comme design modifiable) ;
 * - créer un design vierge au format choisi ;
 * - au retour (bouton « Retour » de l'éditeur Canva, ou « Récupérer depuis Canva »), le design est exporté et rapporté :
 *   une carte reprend le PDF de Canva comme nouvelle base (textes de nouveau modifiables dans ALTAIR), une affiche garde
 *   le PDF et l'image PNG pour le téléchargement.
 * Disponible seulement quand l'application Canva d'ALTAIR est déclarée sur le serveur (CANVA_CLIENT_ID / CANVA_CLIENT_SECRET).
 * Jetons chiffrés (secret-box) dans integration_connections (fournisseur « canva », une ligne par établissement).
 * Rien n'est publié : Canva ne reçoit que les designs que la personne ouvre ou crée.
 */
import { createHash, randomBytes, type JsonWebKey } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  CANVA_API, CANVA_AUTH_URL, CANVA_KEYS_URL, CANVA_PROVIDER, CANVA_REVOKE_URL, CANVA_SCOPES, CANVA_TOKEN_URL,
  canvaFormat, editUrlWithCorrelation, importTitle, isCanvaDownloadUrl, isCorrelation, newCorrelation, pick, pickStr, verifyReturnJwt,
  type CanvaKind,
} from "@/lib/canva/rules";
import { MAX_CARD_BYTES } from "@/lib/carte/rules";
import { exportMenuCardPdf, getMenuCard, replaceMenuCardSource, uploadMenuCard } from "./menu-cards";
import { exportPosterPdf, getPoster } from "./posters";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class CanvaError extends Error {
  constructor(message: string, readonly code: "revoked" | "retryable" | null = null) { super(message); }
}

const IC = schema.integrationConnections;
const D = schema.canvaDesigns;
const FLOW_TTL_MS = 10 * 60_000;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/* ---------- Réseau (remplaçable dans les tests) ---------- */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
let net: Fetch = (url, init) => fetch(url, { ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(30_000) });
let pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Tests : remplace l'accès réseau et l'attente entre deux interrogations. */
export function setCanvaNetworkForTests(f: Fetch | null, wait?: (ms: number) => Promise<void>) {
  net = f ?? ((url, init) => fetch(url, { ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(30_000) }));
  if (wait) pause = wait;
}

/* ---------- Configuration ---------- */
export type CanvaConfig = { ok: true; clientId: string; clientSecret: string; redirectUri: string; returnUri: string } | { ok: false; reason: string };
function publicAppUrl(env: NodeJS.ProcessEnv): string | null {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(env.ALTAIR_DOMAIN)) return `https://${env.ALTAIR_DOMAIN}`;
  return null;
}
export function canvaConfig(env: NodeJS.ProcessEnv = process.env): CanvaConfig {
  const clientId = env.CANVA_CLIENT_ID?.trim(), clientSecret = env.CANVA_CLIENT_SECRET?.trim();
  const base = publicAppUrl(env);
  if (!clientId || !clientSecret) return { ok: false, reason: "La liaison avec Canva arrive bientôt : l'application Canva d'ALTAIR est en cours de validation." };
  if (!base) return { ok: false, reason: "Adresse publique du site non configurée (APP_URL)." };
  if (!encryptionAvailable()) return { ok: false, reason: "Chiffrement des accès non configuré sur le serveur." };
  return { ok: true, clientId, clientSecret, redirectUri: `${base}/connect/oauth/canva/retour`, returnUri: `${base}/canva/retour` };
}
function requireConfig(): Extract<CanvaConfig, { ok: true }> {
  const c = canvaConfig();
  if (!c.ok) throw new CanvaError(c.reason);
  return c;
}
const basic = (c: { clientId: string; clientSecret: string }) => `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`;

/* ---------- Connexion du compte Canva de l'établissement ---------- */
export type CanvaStatus =
  | { state: "unavailable"; reason: string }
  | { state: "disconnected" }
  | { state: "connected"; account: string | null; connectedAt: string | null; error: string | null };

export async function canvaStatus(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<CanvaStatus> {
  assertPermission(ctx, "marketing.view");
  const cfg = canvaConfig();
  const [row] = await dbx.select({ status: IC.status, publicConfig: IC.publicConfig, lastError: IC.lastError }).from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, CANVA_PROVIDER), eq(IC.establishmentId, establishmentId)));
  if (!cfg.ok) return { state: "unavailable", reason: cfg.reason };
  if (!row) return { state: "disconnected" };
  const pc = (row.publicConfig ?? {}) as { account?: string | null; connectedAt?: string | null };
  return { state: "connected", account: pc.account ?? null, connectedAt: pc.connectedAt ?? null, error: row.status === "error" ? row.lastError : null };
}

interface FlowCookie { s: string; v: string; o: string; u: string; e: string; b: string; exp: number }
const b64url = (b: Buffer) => b.toString("base64url");
export const canvaPkceChallenge = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());
/** Page où revenir après la connexion : seulement une page d'ALTAIR. */
const safeBack = (back: string | null | undefined) => (back && /^\/(ma-carte|affichage)(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_%-]*)?$/.test(back) ? back : "/affichage");

/** Début de connexion : adresse de la page Canva et cookie chiffré qui protège le retour. */
export async function beginCanvaConnect(ctx: AccessContext, establishmentId: string, back: string | null, dbx: DB = defaultDb, now = new Date()): Promise<{ url: string; cookie: string }> {
  assertPermission(ctx, "marketing.manage");
  const cfg = requireConfig();
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(48));
  const q = new URLSearchParams({
    code_challenge_method: "s256", response_type: "code", client_id: cfg.clientId, redirect_uri: cfg.redirectUri,
    scope: CANVA_SCOPES.join(" "), state, code_challenge: canvaPkceChallenge(verifier),
  });
  const flow: FlowCookie = { s: state, v: verifier, o: ctx.organizationId, u: ctx.userId, e: e.id, b: safeBack(back), exp: now.getTime() + FLOW_TTL_MS };
  return { url: `${CANVA_AUTH_URL}?${q}`, cookie: seal(JSON.stringify(flow)) };
}

function readFlow(raw: string | null | undefined): FlowCookie | null {
  if (!raw) return null;
  try { const f = JSON.parse(open(raw)) as FlowCookie; return f && typeof f.s === "string" && typeof f.v === "string" && typeof f.e === "string" ? f : null; } catch { return null; }
}

type Tokens = { accessToken: string; refreshToken: string | null; expiresAt: string };
function tokensFrom(tok: unknown, now: Date): Tokens | null {
  const accessToken = pickStr(tok, "access_token");
  if (!accessToken) return null;
  const exp = pick(tok, "expires_in");
  return { accessToken, refreshToken: pickStr(tok, "refresh_token"), expiresAt: new Date(now.getTime() + (typeof exp === "number" ? exp : 3600) * 1000).toISOString() };
}

/** Retour de la page Canva : échange le code, lit le nom du compte (appel réel), enregistre la connexion de l'établissement. */
export async function finishCanvaConnect(ctx: AccessContext, params: { code?: string | null; state?: string | null; error?: string | null }, flowCookie: string | null | undefined,
  dbx: DB = defaultDb, now = new Date()): Promise<{ account: string; back: string }> {
  assertPermission(ctx, "marketing.manage");
  const cfg = requireConfig();
  const flow = readFlow(flowCookie);
  const back = flow?.b ?? "/affichage";
  if (params.error) throw new CanvaError(params.error === "access_denied" ? "Connexion annulée sur la page de Canva : rien n'a été enregistré." : "Canva a refusé la connexion : réessayez.");
  if (!flow || flow.exp < now.getTime() || !params.state || flow.s !== params.state || flow.o !== ctx.organizationId || flow.u !== ctx.userId || !params.code)
    throw new CanvaError("Demande de connexion expirée ou invalide : relancez « Relier mon compte Canva ».");
  const e = await requireEstablishment(ctx, flow.e, dbx);
  const res = await net(CANVA_TOKEN_URL, {
    method: "POST", headers: { Authorization: basic(cfg), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: params.code, code_verifier: flow.v, redirect_uri: cfg.redirectUri }).toString(),
  }).catch(() => null);
  const tokens = res?.ok ? tokensFrom(await res.json().catch(() => null), now) : null;
  if (!tokens) throw new CanvaError("Canva n'a pas confirmé la connexion : relancez « Relier mon compte Canva ».");
  const prof = await net(`${CANVA_API}/users/me/profile`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } }).catch(() => null);
  const profile = prof?.ok ? await prof.json().catch(() => null) : null;
  const meRes = await net(`${CANVA_API}/users/me`, { headers: { Authorization: `Bearer ${tokens.accessToken}` } }).catch(() => null);
  const me = meRes?.ok ? await meRes.json().catch(() => null) : null;
  const userId = pickStr(me, "team_user", "user_id");
  if (!userId) throw new CanvaError("Compte Canva illisible : connexion non enregistrée.");
  const account = pickStr(profile, "profile", "display_name") ?? "Compte Canva";
  const publicConfig = { account, canvaUserId: userId, teamId: pickStr(me, "team_user", "team_id"), connectedBy: ctx.userId, connectedAt: now.toISOString() };
  await dbx.transaction(async (tx) => {
    const [row] = await tx.select({ id: IC.id, publicConfig: IC.publicConfig }).from(IC)
      .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, CANVA_PROVIDER), eq(IC.establishmentId, e.id))).for("update");
    const values = { status: "connected" as const, secretEnc: seal(JSON.stringify(tokens)), publicConfig, lastError: null, lastSyncAt: now };
    const id = row
      ? (await tx.update(IC).set(values).where(and(eq(IC.id, row.id), eq(IC.organizationId, ctx.organizationId))).returning({ id: IC.id }))[0]!.id
      : (await tx.insert(IC).values({ organizationId: ctx.organizationId, establishmentId: e.id, provider: CANVA_PROVIDER, ...values }).returning({ id: IC.id }))[0]!.id;
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "connect.canva", entityType: "integration", entityId: id,
      before: row ? { account: ((row.publicConfig ?? {}) as { account?: string }).account ?? null } : null, after: { account, establishmentId: e.id } });
  });
  return { account, back };
}

/** Délier : accès retiré chez Canva (si possible) et effacé d'ALTAIR. Les designs restent dans le compte Canva de l'établissement. */
export async function disconnectCanva(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx.select({ id: IC.id, secretEnc: IC.secretEnc, publicConfig: IC.publicConfig }).from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, CANVA_PROVIDER), eq(IC.establishmentId, e.id)));
  if (!row) return;
  const cfg = canvaConfig();
  if (cfg.ok && row.secretEnc) {
    try {
      const t = JSON.parse(open(row.secretEnc)) as Tokens;
      const token = t.refreshToken ?? t.accessToken;
      await net(CANVA_REVOKE_URL, { method: "POST", headers: { Authorization: basic(cfg), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString() }).catch(() => null);
    } catch { /* accès illisible : effacé quand même */ }
  }
  await dbx.transaction(async (tx) => {
    await tx.delete(IC).where(and(eq(IC.id, row.id), eq(IC.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "disconnect.canva", entityType: "integration", entityId: row.id,
      before: { account: ((row.publicConfig ?? {}) as { account?: string }).account ?? null, establishmentId: e.id } });
  });
}

/** Jeton d'accès valide de l'établissement (rafraîchi au besoin : chaque jeton de rafraîchissement Canva ne sert qu'une fois). */
async function accessToken(ctx: AccessContext, establishmentId: string, dbx: DB, now = new Date()): Promise<string> {
  const cfg = requireConfig();
  const r = await dbx.transaction(async (tx): Promise<string | { revoked: string }> => {
    const [row] = await tx.select({ id: IC.id, secretEnc: IC.secretEnc }).from(IC)
      .where(and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, CANVA_PROVIDER), eq(IC.establishmentId, establishmentId))).for("update");
    if (!row?.secretEnc) throw new CanvaError("Reliez d'abord le compte Canva de l'établissement.", "revoked");
    let t: Tokens;
    try { t = JSON.parse(open(row.secretEnc)) as Tokens; } catch { throw new CanvaError("Accès Canva illisible : reliez de nouveau le compte Canva.", "revoked"); }
    if (new Date(t.expiresAt).getTime() - 60_000 > now.getTime()) return t.accessToken;
    if (!t.refreshToken) throw new CanvaError("Accès Canva expiré : reliez de nouveau le compte Canva.", "revoked");
    const res = await net(CANVA_TOKEN_URL, {
      method: "POST", headers: { Authorization: basic(cfg), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refreshToken }).toString(),
    }).catch(() => null);
    const next = res?.ok ? tokensFrom(await res.json().catch(() => null), now) : null;
    if (!next) {
      if (res && res.status >= 400 && res.status < 500) return { revoked: row.id };
      throw new CanvaError("Canva ne répond pas pour le moment : réessayez dans un instant.", "retryable");
    }
    await tx.update(IC).set({ secretEnc: seal(JSON.stringify({ ...next, refreshToken: next.refreshToken ?? t.refreshToken })), status: "connected", lastError: null, lastSyncAt: now }).where(eq(IC.id, row.id));
    return next.accessToken;
  });
  if (typeof r === "string") return r;
  // Refus de Canva : l'accès est marqué en erreur (en dehors de la transaction, pour que la marque reste).
  const message = "Accès Canva retiré ou expiré : reliez de nouveau le compte Canva.";
  await dbx.update(IC).set({ status: "error", lastError: message }).where(and(eq(IC.id, r.revoked), eq(IC.organizationId, ctx.organizationId)));
  throw new CanvaError(message, "revoked");
}

/* ---------- Appels à l'API Canva ---------- */
async function api(token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await net(`${CANVA_API}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) } }).catch(() => null);
  if (!res) throw new CanvaError("Canva ne répond pas pour le moment : réessayez dans un instant.", "retryable");
  if (res.status === 401) throw new CanvaError("Accès Canva retiré ou expiré : reliez de nouveau le compte Canva.", "revoked");
  if (res.status === 429) throw new CanvaError("Trop de demandes envoyées à Canva : réessayez dans une minute.", "retryable");
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    console.error("[canva] erreur", res.status, path, pickStr(body, "code"), pickStr(body, "message"));
    throw new CanvaError(res.status === 404 ? "Design introuvable dans le compte Canva relié (supprimé, ou autre compte)." : "Canva a refusé la demande : réessayez.", res.status >= 500 ? "retryable" : null);
  }
  return body;
}

/** Attend la fin d'une tâche Canva (import, export) : au plus ~90 secondes. */
async function waitJob(token: string, path: string): Promise<unknown> {
  for (let i = 0; i < 45; i++) {
    const b = await api(token, path);
    const status = pickStr(b, "job", "status");
    if (status === "success") return pick(b, "job");
    if (status === "failed") {
      console.error("[canva] tâche en échec", path, pickStr(b, "job", "error", "code"), pickStr(b, "job", "error", "message"));
      throw new CanvaError("Canva n'a pas pu traiter ce fichier : réessayez, ou réenregistrez-le en PDF standard.");
    }
    await pause(i < 5 ? 1000 : 2000);
  }
  throw new CanvaError("Canva met trop de temps à répondre : réessayez dans un instant.", "retryable");
}

/** Importe un PDF chez Canva comme design modifiable : identifiant du design et adresse de l'éditeur. */
async function importPdf(token: string, bytes: Uint8Array, title: string): Promise<{ designId: string; editUrl: string }> {
  const start = await api(token, "/imports", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "Import-Metadata": JSON.stringify({ title_base64: importTitle(title), mime_type: "application/pdf" }) },
    body: Buffer.from(bytes),
  });
  const jobId = pickStr(start, "job", "id");
  if (!jobId) throw new CanvaError("Canva n'a pas accepté le fichier : réessayez.");
  const job = await waitJob(token, `/imports/${encodeURIComponent(jobId)}`);
  const designs = pick(job, "result", "designs");
  const first = Array.isArray(designs) ? designs[0] : null;
  const designId = pickStr(first, "id"), editUrl = pickStr(first, "urls", "edit_url");
  if (!designId || !editUrl) throw new CanvaError("Canva n'a pas renvoyé le design importé : réessayez.");
  return { designId, editUrl };
}

async function designEditUrl(token: string, designId: string): Promise<string> {
  const b = await api(token, `/designs/${encodeURIComponent(designId)}`);
  const url = pickStr(b, "design", "urls", "edit_url");
  if (!url) throw new CanvaError("Canva n'a pas renvoyé l'adresse du design : réessayez.");
  return url;
}

/** Exporte un design (PDF ou PNG) et télécharge le fichier (adresse de Canva seulement, 30 Mo au plus). */
async function exportDesign(token: string, designId: string, type: "pdf" | "png"): Promise<Buffer> {
  const start = await api(token, "/exports", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ design_id: designId, format: type === "pdf" ? { type: "pdf" } : { type: "png", pages: [1] } }),
  });
  const jobId = pickStr(start, "job", "id");
  if (!jobId) throw new CanvaError("Canva n'a pas lancé l'export : réessayez.");
  const job = await waitJob(token, `/exports/${encodeURIComponent(jobId)}`);
  const urls = pick(job, "urls");
  const url = Array.isArray(urls) && typeof urls[0] === "string" ? urls[0] : null;
  if (!url || !isCanvaDownloadUrl(url)) throw new CanvaError("Canva n'a pas renvoyé le fichier exporté : réessayez.");
  const res = await net(url).catch(() => null);
  if (!res?.ok) throw new CanvaError("Téléchargement du fichier Canva impossible : réessayez.", "retryable");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 30 * 1024 * 1024) throw new CanvaError("Fichier Canva trop lourd (30 Mo au plus).");
  return buf;
}

/* ---------- Designs reliés ---------- */
export type CanvaDesignRow = {
  id: string; establishmentId: string; kind: CanvaKind; menuCardId: string | null; posterId: string | null; title: string;
  width: number | null; height: number | null; hasPdf: boolean; hasPng: boolean; lastImportAt: Date | null; updatedAt: Date;
};
const cols = { id: D.id, establishmentId: D.establishmentId, kind: D.kind, menuCardId: D.menuCardId, posterId: D.posterId, title: D.title, width: D.width, height: D.height,
  lastImportAt: D.lastImportAt, updatedAt: D.updatedAt, canvaDesignId: D.canvaDesignId, correlation: D.correlation };
type Full = CanvaDesignRow & { canvaDesignId: string; correlation: string };

async function loadDesign(ctx: AccessContext, where: ReturnType<typeof eq>, dbx: DB): Promise<Full> {
  const [r] = await dbx.select({ ...cols, hasPdf: D.lastPdf, hasPng: D.lastPng }).from(D).where(and(where, eq(D.organizationId, ctx.organizationId), isNull(D.archivedAt)));
  if (!r) throw new CanvaError("Design Canva introuvable.");
  if (ctx.establishmentIds !== null && !ctx.establishmentIds.includes(r.establishmentId)) throw new CanvaError("Design Canva introuvable.");
  return { ...r, kind: r.kind as CanvaKind, hasPdf: !!r.hasPdf, hasPng: !!r.hasPng };
}
export async function getCanvaDesign(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<CanvaDesignRow> {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new CanvaError("Design Canva introuvable.");
  const { canvaDesignId: _c, correlation: _k, ...row } = await loadDesign(ctx, eq(D.id, id), dbx);
  return row;
}

/** Créations Canva libres (sans carte ni affiche ALTAIR) d'un type, et designs reliés à une carte ou une affiche. */
export async function listCanvaDesigns(ctx: AccessContext, establishmentIds: string[], kind: CanvaKind, dbx: DB = defaultDb): Promise<CanvaDesignRow[]> {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  const rows = await dbx.select({ ...cols, hasPdf: D.lastPdf, hasPng: D.lastPng }).from(D)
    .where(and(eq(D.organizationId, ctx.organizationId), inArray(D.establishmentId, establishmentIds), eq(D.kind, kind), isNull(D.archivedAt)))
    .orderBy(desc(D.updatedAt));
  return rows.map(({ canvaDesignId: _c, correlation: _k, hasPdf, hasPng, ...r }) => ({ ...r, kind: r.kind as CanvaKind, hasPdf: !!hasPdf, hasPng: !!hasPng }));
}
export async function canvaDesignFor(ctx: AccessContext, target: { menuCardId?: string; posterId?: string }, dbx: DB = defaultDb): Promise<CanvaDesignRow | null> {
  assertPermission(ctx, "marketing.view");
  const where = target.menuCardId ? eq(D.menuCardId, target.menuCardId) : target.posterId ? eq(D.posterId, target.posterId) : null;
  if (!where) return null;
  try { const { canvaDesignId: _c, correlation: _k, ...row } = await loadDesign(ctx, where, dbx); return row; } catch { return null; }
}

/** Fichier rapporté de Canva (PDF ou image PNG de la première page). */
export async function canvaDesignFile(ctx: AccessContext, id: string, type: "pdf" | "png", dbx: DB = defaultDb): Promise<{ bytes: Buffer; title: string } | null> {
  const d = await getCanvaDesign(ctx, id, dbx);
  const [r] = await dbx.select({ pdf: D.lastPdf, png: D.lastPng }).from(D).where(and(eq(D.id, d.id), eq(D.organizationId, ctx.organizationId)));
  const bytes = type === "pdf" ? r?.pdf : r?.png;
  return bytes ? { bytes, title: d.title } : null;
}

async function insertLink(ctx: AccessContext, v: { establishmentId: string; kind: CanvaKind; menuCardId?: string | null; posterId?: string | null; canvaDesignId: string; title: string; width?: number | null; height?: number | null; action: string }, dbx: DB): Promise<Full> {
  const correlation = newCorrelation();
  const id = await dbx.transaction(async (tx) => {
    const [r] = await tx.insert(D).values({
      organizationId: ctx.organizationId, establishmentId: v.establishmentId, kind: v.kind, menuCardId: v.menuCardId ?? null, posterId: v.posterId ?? null,
      canvaDesignId: v.canvaDesignId, correlation, title: v.title.slice(0, 200), width: v.width ?? null, height: v.height ?? null, createdBy: ctx.userId,
    }).returning({ id: D.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: v.action, entityType: "canva_design", entityId: r!.id,
      after: { kind: v.kind, menuCardId: v.menuCardId ?? null, posterId: v.posterId ?? null, title: v.title } });
    return r!.id;
  });
  return loadDesign(ctx, eq(D.id, id), dbx);
}

/** Ouvrir une carte d'ALTAIR dans Canva : importée la première fois (PDF de la version, textes modifiés compris), rouverte ensuite. */
export async function openCardInCanva(ctx: AccessContext, menuCardId: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const card = await getMenuCard(ctx, menuCardId, dbx);
  await requireEstablishment(ctx, card.establishmentId, dbx);
  const token = await accessToken(ctx, card.establishmentId, dbx);
  const existing = await loadDesign(ctx, eq(D.menuCardId, card.id), dbx).catch(() => null);
  if (existing) return editUrlWithCorrelation(await designEditUrl(token, existing.canvaDesignId), existing.correlation);
  const { bytes } = await exportMenuCardPdf(ctx, card.id, dbx);
  const imported = await importPdf(token, bytes, card.title);
  const link = await insertLink(ctx, { establishmentId: card.establishmentId, kind: "carte", menuCardId: card.id, canvaDesignId: imported.designId, title: card.title, action: "canva.open_card" }, dbx);
  return editUrlWithCorrelation(imported.editUrl, link.correlation);
}

/** Ouvrir une affiche d'ALTAIR dans Canva (PDF de l'affiche, sans fond perdu ni traits de coupe). */
export async function openPosterInCanva(ctx: AccessContext, posterId: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const p = await getPoster(ctx, posterId, dbx);
  await requireEstablishment(ctx, p.establishmentId, dbx);
  const token = await accessToken(ctx, p.establishmentId, dbx);
  const existing = await loadDesign(ctx, eq(D.posterId, p.id), dbx).catch(() => null);
  if (existing) return editUrlWithCorrelation(await designEditUrl(token, existing.canvaDesignId), existing.correlation);
  const { bytes } = await exportPosterPdf(ctx, p.id, { format: p.format, orientation: p.orientation, bleed: 0, marks: false, sheet: false }, dbx);
  const imported = await importPdf(token, bytes, p.title);
  const link = await insertLink(ctx, { establishmentId: p.establishmentId, kind: "affiche", posterId: p.id, canvaDesignId: imported.designId, title: p.title, action: "canva.open_poster" }, dbx);
  return editUrlWithCorrelation(imported.editUrl, link.correlation);
}

/** Créer un design vierge dans Canva au format choisi (carte ou affiche). */
export async function createCanvaDesign(ctx: AccessContext, input: { establishmentId: string; kind: CanvaKind; format: string; title?: string | null }, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  const f = canvaFormat(input.format);
  if (!f || !(f.kinds as readonly string[]).includes(input.kind)) throw new CanvaError("Format inconnu.");
  const title = (input.title ?? "").trim().slice(0, 120) || (input.kind === "carte" ? "Nouvelle carte" : "Nouvelle affiche");
  const token = await accessToken(ctx, e.id, dbx);
  const b = await api(token, "/designs", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "type_and_asset", design_type: { type: "custom", width: f.width, height: f.height }, title }),
  });
  const designId = pickStr(b, "design", "id"), editUrl = pickStr(b, "design", "urls", "edit_url");
  if (!designId || !editUrl) throw new CanvaError("Canva n'a pas créé le design : réessayez.");
  const link = await insertLink(ctx, { establishmentId: e.id, kind: input.kind, canvaDesignId: designId, title, width: f.width, height: f.height, action: "canva.create" }, dbx);
  return editUrlWithCorrelation(editUrl, link.correlation);
}

/** Rouvrir un design relié dans Canva. */
export async function reopenCanvaDesign(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(id)) throw new CanvaError("Design Canva introuvable.");
  const d = await loadDesign(ctx, eq(D.id, id), dbx);
  const token = await accessToken(ctx, d.establishmentId, dbx);
  return editUrlWithCorrelation(await designEditUrl(token, d.canvaDesignId), d.correlation);
}

/* ---------- Retour de Canva ---------- */
let jwksCache: { at: number; keys: JsonWebKey[] } | null = null;
async function canvaKeys(force = false): Promise<JsonWebKey[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 60 * 60_000) return jwksCache.keys;
  const res = await net(CANVA_KEYS_URL).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  const keys = pick(body, "keys");
  if (!Array.isArray(keys) || !keys.length) throw new CanvaError("Clés de Canva illisibles : réessayez dans un instant.", "retryable");
  jwksCache = { at: Date.now(), keys: keys as JsonWebKey[] };
  return jwksCache.keys;
}
/** Tests : oublie les clés publiques de Canva gardées en mémoire. */
export const resetCanvaKeysForTests = () => { jwksCache = null; };

/** Bouton « Retour » de l'éditeur Canva : jeton vérifié, design retrouvé dans l'organisation de la personne connectée. */
export async function resolveCanvaReturn(ctx: AccessContext, jwt: string, dbx: DB = defaultDb, now = new Date()): Promise<CanvaDesignRow> {
  assertPermission(ctx, "marketing.view");
  const cfg = requireConfig();
  let claims;
  try { claims = verifyReturnJwt(jwt, await canvaKeys(), cfg.clientId, now); } catch (e) {
    if (e instanceof CanvaError) throw e;
    // Clé tournée chez Canva : une seule relecture des clés publiques.
    try { claims = verifyReturnJwt(jwt, await canvaKeys(true), cfg.clientId, now); } catch (e2) { throw new CanvaError((e2 as Error).message); }
  }
  if (!isCorrelation(claims.correlationState)) throw new CanvaError("Retour Canva sans référence ALTAIR.");
  const { canvaDesignId: _c, correlation: _k, ...row } = await loadDesign(ctx, eq(D.correlation, claims.correlationState), dbx);
  return row;
}

/**
 * Rapporte le design depuis Canva : carte = le PDF devient la nouvelle base de la carte (ou une nouvelle carte pour une création),
 * affiche = PDF et image PNG gardés pour le téléchargement. Renvoie la page où aller.
 */
export async function pullCanvaDesign(ctx: AccessContext, id: string, dbx: DB = defaultDb, now = new Date()): Promise<{ href: string; message: string }> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(id)) throw new CanvaError("Design Canva introuvable.");
  const d = await loadDesign(ctx, eq(D.id, id), dbx);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const token = await accessToken(ctx, d.establishmentId, dbx);
  const pdf = await exportDesign(token, d.canvaDesignId, "pdf");
  if (d.kind === "carte") {
    if (pdf.length > MAX_CARD_BYTES) throw new CanvaError("Le PDF exporté par Canva dépasse 25 Mo : allégez les images de la carte dans Canva.");
    const bytes = new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.length);
    let cardId = d.menuCardId;
    if (cardId) await replaceMenuCardSource(ctx, cardId, { fileName: `${d.title}.pdf`, bytes, origin: "canva" }, dbx);
    else cardId = await uploadMenuCard(ctx, { establishmentId: d.establishmentId, fileName: `${d.title}.pdf`, bytes, title: d.title }, dbx);
    await dbx.transaction(async (tx) => {
      await tx.update(D).set({ menuCardId: cardId, lastPdf: pdf, lastImportAt: now, updatedAt: now }).where(and(eq(D.id, d.id), eq(D.organizationId, ctx.organizationId)));
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "canva.pull", entityType: "canva_design", entityId: d.id, after: { kind: "carte", menuCardId: cardId, size: pdf.length } });
    });
    return { href: `/ma-carte/${cardId}`, message: "Carte rapportée de Canva : ses textes sont de nouveau modifiables ici." };
  }
  const png = await exportDesign(token, d.canvaDesignId, "png").catch(() => null);
  await dbx.transaction(async (tx) => {
    await tx.update(D).set({ lastPdf: pdf, lastPng: png, lastImportAt: now, updatedAt: now }).where(and(eq(D.id, d.id), eq(D.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "canva.pull", entityType: "canva_design", entityId: d.id, after: { kind: "affiche", posterId: d.posterId, size: pdf.length } });
  });
  return { href: d.posterId ? `/affichage/${d.posterId}` : `/affichage/canva/${d.id}`, message: "Affiche rapportée de Canva : prête à télécharger." };
}

/** Retirer un design de la liste (il reste dans le compte Canva). */
export async function archiveCanvaDesign(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(id)) throw new CanvaError("Design Canva introuvable.");
  const d = await loadDesign(ctx, eq(D.id, id), dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(D).set({ archivedAt: new Date() }).where(and(eq(D.id, d.id), eq(D.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "canva.archive", entityType: "canva_design", entityId: d.id, before: { title: d.title } });
  });
}
