/**
 * Impression directe sur une Brother QL (v0.319) avec l'application gratuite Brother « Smooth Print » (iPad, iPhone, Android).
 *
 * Un bouton d'ALTAIR ouvre `brotherwebprint://print?filename=<lien du PDF>&size=<rouleau>` : Smooth Print télécharge le PDF
 * et l'envoie à l'imprimante (Wi-Fi ou Bluetooth), sans passer par la feuille d'impression du système.
 * Doc Brother (vérifiée le 2026-12-11) : https://support.brother.com/g/s/es/htmldoc/smoothprint/reference/pdf_printing/
 * Modèles QL pris en charge : QL-820NWB(c), QL-1110NWB(c). iOS 14.1+, Android 8+.
 *
 * Smooth Print n'a pas la session du navigateur : le lien du PDF porte un jeton signé (HMAC-SHA256, clé dérivée de
 * ALTAIR_ENCRYPTION_KEY) qui fixe l'organisation et les étiquettes et expire après 10 minutes.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Étiquettes au plus dans une impression. */
export const PRINT_MAX_LABELS = 100;
export const PRINT_LINK_TTL_MS = 10 * 60_000;

const FALLBACK = Symbol.for("altair.print-link.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };
function secret(env: Record<string, string | undefined> = process.env): Buffer {
  const hex = env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:label-print-link:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}

export interface PrintLinkPayload {
  org: string;
  ids: string[];
  exp: number;
  copies: number | null;
}

const sign = (body: string, env?: Record<string, string | undefined>) =>
  createHmac("sha256", secret(env)).update(body).digest("base64url");

export function createPrintToken(
  p: { org: string; ids: string[]; copies?: number | null },
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): string {
  const payload: PrintLinkPayload = {
    org: p.org,
    ids: p.ids.slice(0, PRINT_MAX_LABELS),
    exp: now.getTime() + PRINT_LINK_TTL_MS,
    copies: p.copies ?? null,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, env)}`;
}

/** Jeton vérifié et non expiré, sinon null. */
export function readPrintToken(
  token: string,
  now: Date = new Date(),
  env?: Record<string, string | undefined>,
): PrintLinkPayload | null {
  // C01-103 : 100 étiquettes font environ 5 300 caractères ; à 4 000, le lien était refusé dès la 75e.
  const m = /^([A-Za-z0-9_-]{10,6000})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign(m[1]!, env)),
    got = Buffer.from(m[2]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as PrintLinkPayload;
    if (typeof p.org !== "string" || !Array.isArray(p.ids) || typeof p.exp !== "number" || p.exp < now.getTime())
      return null;
    return p;
  } catch {
    return null;
  }
}
