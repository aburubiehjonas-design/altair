import webpush from "web-push";
import type { PushLevel } from "./priority";

/**
 * Canal « push » (Web Push, norme W3C Push API + VAPID, RFC 8292) : gratuit, passe par le service de notification
 * du navigateur (Google, Mozilla, Apple). Les clés VAPID sont créées par ALTAIR et la clé privée est chiffrée en base.
 * ALTAIR_PUSH_TRANSPORT=log : aucun envoi réel (tests).
 */
export interface PushKeys {
  publicKey: string;
  privateKey: string;
}
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushPayload {
  title: string;
  body: string;
  href: string | null;
  /** Étiquette de remplacement : une par alerte (voir pushTag). */
  tag?: string;
  /** Sujet : regroupe les notifications sur iPhone. */
  category?: string;
  level?: PushLevel;
}
export type PushOutcome = { ok: true } | { ok: false; gone: boolean; error: string };

export const pushLogTransport = () => process.env.ALTAIR_PUSH_TRANSPORT === "log";
export const sentPushLog: { endpoint: string; payload: PushPayload }[] = [];

export function generatePushKeys(): PushKeys {
  return webpush.generateVAPIDKeys();
}

/** Adresse du point d'envoi autorisée : https seulement (pas d'adresse interne fournie par un navigateur malveillant). */
export function safeEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^[\d.]+$/.test(h) || h.includes(":"))
      return false;
    return endpoint.length <= 1000;
  } catch {
    return false;
  }
}

export async function sendPush(
  target: PushTarget,
  payload: PushPayload,
  keys: PushKeys,
  subject: string,
): Promise<PushOutcome> {
  if (!safeEndpoint(target.endpoint)) return { ok: false, gone: true, error: "Adresse d'envoi refusée." };
  if (pushLogTransport()) {
    sentPushLog.push({ endpoint: target.endpoint, payload });
    return { ok: true };
  }
  try {
    await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
      {
        vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: 24 * 3600,
        timeout: 15_000,
      },
    );
    return { ok: true };
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410)
      return {
        ok: false,
        gone: true,
        error: "Appareil désinscrit (notifications coupées ou application désinstallée).",
      };
    return {
      ok: false,
      gone: false,
      error: (code ? `Service de notification : erreur ${code}` : ((e as Error).message ?? "Erreur inconnue")).slice(
        0,
        300,
      ),
    };
  }
}
