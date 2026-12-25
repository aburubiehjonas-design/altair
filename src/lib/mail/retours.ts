import { ADDRESS_REFUSED } from "@/lib/mail/refus";

/**
 * Avis de non-remise (audit 360°, chantier 16, tour 54). Gmail accepte presque toute adresse au moment de l'envoi, puis renvoie
 * un avis quelques secondes ou heures plus tard : sans le lire, un e-mail jamais arrivé restait « envoyé ».
 *
 * L'avis (RFC 3464) recopie les en-têtes de l'e-mail refusé, donc notre numéro d'envoi. Lui seul désigne l'e-mail : il ne se
 * devine pas, un faux avis écrit par un inconnu ne touche rien.
 */
export const SEND_ID_HEADER = "X-Altair-Envoi";

export interface Bounce {
  /** Numéro de l'e-mail dans la file d'envoi. */
  mailId: string;
  reason: string;
}

const SEND_ID = new RegExp(`^${SEND_ID_HEADER}:\\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\s*$`, "im");

/** Refus définitif lu dans la source d'un avis ; null : simple retard, ou avis qui ne parle pas d'un e-mail d'ALTAIR. */
export function readBounce(source: string): Bounce | null {
  const mailId = SEND_ID.exec(source)?.[1]?.toLowerCase();
  const status = /^Status:\s*(\d\.\d{1,3}\.\d{1,3})/im.exec(source)?.[1];
  // « delayed » : Gmail essaie encore, un second avis dira la fin.
  if (!mailId || !status?.startsWith("5.") || !/^Action:\s*failed\b/im.test(source)) return null;
  return { mailId, reason: reasonOf(status) };
}

function reasonOf(status: string): string {
  if (/^5\.1\.\d+$/.test(status)) return ADDRESS_REFUSED;
  if (status === "5.2.2") return "Boîte de réception du destinataire pleine.";
  return "E-mail refusé par la messagerie du destinataire.";
}
