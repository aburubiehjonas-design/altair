/**
 * Livraison prévue un jour férié (audit de l'appli Commande, tour 41) : certains fournisseurs livrent, d'autres non, et
 * ALTAIR ne le sait pas. La date n'est donc jamais changée toute seule : la personne est prévenue et choisit.
 * Jours fériés de métropole (Code du travail, art. L3133-1).
 */
import { publicHolidayOn } from "@/lib/forecast/calendar";

export function holidayDeliveryWarning(date: string | null | undefined): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const label = publicHolidayOn(date);
  return label ? `Jour férié (${label}) : vérifiez que ce fournisseur livre ce jour-là.` : null;
}

/** Livraison un jour où le restaurant est noté fermé : personne pour la recevoir (C03-311). La date reste au choix. */
export function closedDeliveryWarning(date: string | null | undefined, closed: readonly string[]): string | null {
  return date && closed.includes(date)
    ? "Le restaurant est noté fermé ce jour-là : choisissez un autre jour, ou prévoyez quelqu'un pour la recevoir."
    : null;
}
