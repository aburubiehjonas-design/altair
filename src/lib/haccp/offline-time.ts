import { z } from "zod";
import { HaccpError } from "@/lib/haccp/errors";

/** H-12 : enregistrement fait sans réseau puis envoyé au retour du réseau (heure de l'appareil, 72 h au plus). */
export type OfflineMark = { at: string; clientRef: string };
const OFFLINE_MAX_HOURS = 72;
const offlineSchema = z.object({
  at: z.string().datetime({ offset: true, message: "Heure hors ligne invalide" }),
  clientRef: z.string().uuid("Enregistrement hors ligne invalide"),
});
export function offlineTime(o: OfflineMark, now: Date): Date {
  const v = offlineSchema.parse(o);
  const at = new Date(v.at);
  if (at.getTime() > now.getTime() + 5 * 60_000)
    throw new HaccpError("Heure dans le futur : vérifiez l'heure de l'appareil.");
  if (at.getTime() < now.getTime() - OFFLINE_MAX_HOURS * 3600_000)
    throw new HaccpError(`Saisie hors ligne trop ancienne (plus de ${OFFLINE_MAX_HOURS} h) : refaites-la.`);
  return at;
}
