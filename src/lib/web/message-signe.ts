/**
 * Réponse d'ALTAIR portée par l'adresse de la page (« ?erreur=… » au retour de Google, de Facebook ou d'un formulaire). Elle
 * part avec une clé (HMAC-SHA256, dérivée de ALTAIR_ENCRYPTION_KEY) liée au compte connecté ; sans la bonne clé, rien ne
 * s'affiche (C13-195). Quand la liste des réponses est connue, un simple code (« ?pl=payee ») reste préférable.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const LONGUEUR_MAX = 300;
const FALLBACK = Symbol.for("altair.message-signe.secret");
type G = typeof globalThis & { [FALLBACK]?: Buffer };

function secret(): Buffer {
  const hex = process.env.ALTAIR_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex))
    return createHmac("sha256", Buffer.from(hex, "hex")).update("altair:message-adresse:v1").digest();
  const g = globalThis as G;
  return (g[FALLBACK] ??= randomBytes(32));
}
const cle = (userId: string, texte: string) =>
  createHmac("sha256", secret()).update(`${userId}\n${texte}`).digest("base64url").slice(0, 22);

/** Valeur à mettre dans l'adresse (à passer par encodeURIComponent, comme tout paramètre). */
export const messageSigne = (userId: string, texte: string): string => `${cle(userId, texte)}.${texte}`;

/** Texte à afficher, ou null si le paramètre manque, a été modifié ou a été préparé pour un autre compte. */
export function lireMessage(userId: string, valeur: string | string[] | undefined): string | null {
  if (typeof valeur !== "string" || valeur[22] !== ".") return null;
  const texte = valeur.slice(23);
  const recue = Buffer.from(valeur.slice(0, 22)),
    voulue = Buffer.from(cle(userId, texte));
  return texte && recue.length === voulue.length && timingSafeEqual(recue, voulue)
    ? texte.slice(0, LONGUEUR_MAX)
    : null;
}
