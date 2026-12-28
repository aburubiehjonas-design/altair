import { jourParis } from "@/lib/format/date-heure";

const fr = (d: string) => d.split("-").reverse().join("/");

/**
 * Demande en attente (tour 122) : la date d'envoi, puis ce qu'il reste à faire quand les jours demandés sont passés sans
 * réponse. « En attente » restait affiché pour toujours, comme si une réponse pouvait encore venir.
 */
export function waitingText(sentAt: Date, lastDay: string, now: Date = new Date()): { text: string; late: boolean } {
  const sent = `Envoyée le ${fr(jourParis(sentAt))}`;
  return lastDay < jourParis(now)
    ? { text: `${sent}, date passée sans réponse : voyez avec votre responsable.`, late: true }
    : { text: sent, late: false };
}
