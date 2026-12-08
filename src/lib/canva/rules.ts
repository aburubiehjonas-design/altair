/**
 * Canva (v0.279) : règles pures (sans réseau). Formats proposés pour une création vierge, clé de corrélation du retour,
 * vérification du jeton de retour (JWT RS256 signé par Canva, clés publiques JWKS) et lecture des réponses de l'API.
 * Sources : canva.dev/docs/connect (authentification, designs, design imports, exports, return navigation), lues le 08/12/2026.
 */
import { createPublicKey, randomBytes, verify, type JsonWebKey } from "node:crypto";

export const CANVA_AUTH_URL = "https://www.canva.com/api/oauth/authorize";
export const CANVA_API = "https://api.canva.com/rest/v1";
export const CANVA_TOKEN_URL = `${CANVA_API}/oauth/token`;
export const CANVA_REVOKE_URL = `${CANVA_API}/oauth/revoke`;
export const CANVA_KEYS_URL = `${CANVA_API}/connect/keys`;
/** Lire et créer des designs, les exporter, lire le nom du compte. Rien d'autre (ni dossiers, ni commentaires, ni marque). */
export const CANVA_SCOPES = ["design:meta:read", "design:content:read", "design:content:write", "profile:read"] as const;
export const CANVA_PROVIDER = "canva";

export type CanvaKind = "carte" | "affiche";

/** Création vierge : tailles en pixels (Canva : 40 à 8 000 px par côté, 25 millions de pixels au plus). */
export const CANVA_FORMATS = [
  { code: "a4_portrait", label: "A4 portrait (impression)", width: 2480, height: 3508, kinds: ["carte", "affiche"] },
  { code: "a4_paysage", label: "A4 paysage (impression)", width: 3508, height: 2480, kinds: ["carte", "affiche"] },
  { code: "a3_portrait", label: "A3 portrait (impression)", width: 3508, height: 4961, kinds: ["carte", "affiche"] },
  { code: "a3_paysage", label: "A3 paysage (impression)", width: 4961, height: 3508, kinds: ["carte", "affiche"] },
  { code: "dl", label: "Carte longue DL (10 × 21 cm)", width: 1240, height: 2480, kinds: ["carte"] },
  { code: "insta_carre", label: "Instagram carré (1080 × 1080)", width: 1080, height: 1080, kinds: ["affiche"] },
  { code: "insta_portrait", label: "Instagram portrait (1080 × 1350)", width: 1080, height: 1350, kinds: ["affiche"] },
  { code: "story", label: "Story Instagram ou Facebook (1080 × 1920)", width: 1080, height: 1920, kinds: ["affiche"] },
  { code: "facebook", label: "Publication Facebook (1200 × 630)", width: 1200, height: 630, kinds: ["affiche"] },
  { code: "google", label: "Actualité Google (1200 × 900)", width: 1200, height: 900, kinds: ["affiche"] },
] as const satisfies readonly { code: string; label: string; width: number; height: number; kinds: readonly CanvaKind[] }[];
export type CanvaFormat = (typeof CANVA_FORMATS)[number];
export const canvaFormat = (code: string): CanvaFormat | null => CANVA_FORMATS.find((f) => f.code === code) ?? null;
export const canvaFormatsFor = (kind: CanvaKind) => CANVA_FORMATS.filter((f) => (f.kinds as readonly string[]).includes(kind));

/** Clé de corrélation : 24 caractères sûrs dans une adresse (Canva : 50 au plus). */
export const newCorrelation = () => randomBytes(18).toString("base64url");
export const isCorrelation = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{16,50}$/.test(v);

/** Adresse de l'éditeur Canva avec la clé de corrélation (le bouton « Retour » de Canva la renvoie à ALTAIR). */
export function editUrlWithCorrelation(editUrl: string, correlation: string): string {
  const u = new URL(editUrl);
  if (u.protocol !== "https:" || !/(^|\.)canva\.com$/.test(u.hostname)) throw new Error("Adresse Canva inattendue.");
  u.searchParams.set("correlation_state", correlation);
  return u.toString();
}

/** Fichier exporté par Canva : seulement depuis une adresse https de Canva. */
export function isCanvaDownloadUrl(url: string): boolean {
  try { const u = new URL(url); return u.protocol === "https:" && /(^|\.)canva\.com$/.test(u.hostname); } catch { return false; }
}

/** Titre envoyé à l'import (Canva : 50 caractères au plus, en base64). */
export const importTitle = (title: string) => Buffer.from((title.trim() || "ALTAIR").slice(0, 50), "utf8").toString("base64");

export type ReturnClaims = { correlationState: string; userId: string | null; teamId: string | null; designId: string | null };

/**
 * Vérifie le jeton de retour (« correlation_jwt ») : signature RS256 avec une clé publique de Canva, destinataire = notre
 * application, type « rti », non expiré. Renvoie la clé de corrélation. Lève une erreur sinon.
 */
export function verifyReturnJwt(jwt: string, keys: JsonWebKey[], clientId: string, now: Date = new Date()): ReturnClaims {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("Jeton de retour illisible.");
  const [h, p, sig] = parts as [string, string, string];
  let header: { alg?: string; kid?: string }, payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch { throw new Error("Jeton de retour illisible."); }
  if (header.alg !== "RS256") throw new Error("Signature du jeton de retour non prise en charge.");
  const candidates = keys.filter((k) => k.kty === "RSA" && (!header.kid || k.kid === header.kid));
  const ok = candidates.some((k) => {
    try { return verify("RSA-SHA256", Buffer.from(`${h}.${p}`), createPublicKey({ key: k, format: "jwk" }), Buffer.from(sig, "base64url")); } catch { return false; }
  });
  if (!ok) throw new Error("Signature du jeton de retour invalide.");
  const aud = payload.aud;
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) throw new Error("Jeton de retour destiné à une autre application.");
  if (payload.type !== undefined && payload.type !== "rti") throw new Error("Jeton de retour inattendu.");
  if (typeof payload.exp !== "number" || payload.exp * 1000 < now.getTime()) throw new Error("Retour Canva expiré : rouvrez le design depuis ALTAIR.");
  const cs = payload.correlation_state;
  if (!isCorrelation(cs)) throw new Error("Retour Canva sans référence ALTAIR.");
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return { correlationState: cs, userId: str(payload.sub), teamId: str(payload.team_id), designId: str(payload.design_id) };
}

/** Lecture prudente d'une réponse JSON de l'API Canva. */
export const pick = (o: unknown, ...path: string[]): unknown => path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);
export const pickStr = (o: unknown, ...path: string[]): string | null => { const v = pick(o, ...path); return typeof v === "string" && v ? v : null; };
