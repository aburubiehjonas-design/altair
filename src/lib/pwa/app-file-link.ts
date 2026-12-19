/**
 * Lien signé d'un fichier ALTAIR ouvert dans le navigateur du téléphone depuis une application des stores (v0.590,
 * audit des applis AP-01/AP-02). Le jeton (HMAC-SHA256, clé dérivée de ALTAIR_ENCRYPTION_KEY, 5 minutes) fixe la
 * personne, l'organisation, l'adresse exacte du fichier (chemin et paramètres) et le restaurant choisi : la route
 * /ouvrir/<jeton> ne peut rien ouvrir d'autre, et rejoue les droits de la personne au moment de l'ouverture.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isAppFileRoute } from "./app-files";

export const APP_FILE_LINK_TTL_MS = 5 * 60_000;

export interface AppFileLinkPayload {
  /** Personne. */
  u: string;
  /** Organisation. */
  o: string;
  /** Chemin et paramètres du fichier (commence par « / »). */
  p: string;
  /** Restaurant choisi dans l'application (témoin altair_etablissement), ou null. */
  e: string | null;
  exp: number;
}

const FALLBACK = Symbol.for("altair.app-file-link.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };
function secret(env: Record<string, string | undefined> = process.env): Buffer {
  const hex = env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:app-file-link:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}
const sign = (body: string, env?: Record<string, string | undefined>) =>
  createHmac("sha256", secret(env)).update(body).digest("base64url");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chemin acceptable : interne (une seule barre oblique au début), sans retour à la ligne, et vers un fichier connu. */
export function safeFilePath(path: string): boolean {
  return (
    typeof path === "string" &&
    path.length <= 2000 &&
    /^\/(?![/\\])/.test(path) &&
    !/[\s\\]/.test(path) &&
    !path.includes("..") &&
    isAppFileRoute(path)
  );
}

export function createAppFileToken(
  p: Omit<AppFileLinkPayload, "exp">,
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): string {
  if (!safeFilePath(p.p)) throw new Error("Ce lien ne mène pas à un fichier ALTAIR.");
  const payload: AppFileLinkPayload = {
    u: p.u,
    o: p.o,
    p: p.p,
    e: p.e && UUID.test(p.e) ? p.e : null,
    exp: now.getTime() + APP_FILE_LINK_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, env)}`;
}

/** Jeton vérifié, non expiré, vers un fichier connu ; sinon null. */
export function readAppFileToken(
  token: string,
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): AppFileLinkPayload | null {
  const m = /^([A-Za-z0-9_-]{10,4000})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign(m[1]!, env)),
    got = Buffer.from(m[2]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as AppFileLinkPayload;
    if (typeof p.exp !== "number" || p.exp < now.getTime()) return null;
    if (!UUID.test(p.u ?? "") || !UUID.test(p.o ?? "") || !safeFilePath(p.p)) return null;
    if (p.e !== null && !(typeof p.e === "string" && UUID.test(p.e))) return null;
    return p;
  } catch {
    return null;
  }
}
