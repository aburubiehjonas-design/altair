import { parisHHMM } from "@/lib/team/clock";

/** Une newsletter fait sonner le téléphone des clients : rien ne part de 22 h à 8 h, heure de Paris. */
const SOIR = 22;
const MATIN = 8;
const DEPART = 9;

/**
 * Newsletter validée la nuit, souvent après le service : elle part à 9 h (C07-239). Null : tout de suite. Même interrupteur
 * que les alertes de nuit, coupé pour les tests lancés à toute heure.
 */
export function departNewsletter(now: Date): Date | null {
  if (process.env.ALTAIR_PUSH_NIGHT === "off") return null;
  const [h = 0, m = 0] = parisHHMM(now).split(":").map(Number);
  if (h >= MATIN && h < SOIR) return null;
  const at = new Date(now.getTime() + (((DEPART + 24 - h) % 24) * 60 - m) * 60_000);
  at.setUTCSeconds(0, 0);
  // Nuit du changement d'heure : une heure de plus ou de moins pour tomber sur 9 h.
  return new Date(at.getTime() + (DEPART - Number(parisHHMM(at).slice(0, 2))) * 3_600_000);
}
