/**
 * Accès Meta à renouveler (tour 83). Documentation de Meta relue le 27/12/2026 :
 * - « Authentication Versus Data Access » : 90 jours après la dernière connexion de la personne, l'application n'a plus accès
 *   à ses données, sauf pour une liste d'autorisations de page où aucune `instagram_*` ne figure ;
 * - « Debug Token » : `data_access_expires_at` (cette date-là) et `expires_at` (fin du jeton ; 0 : jamais).
 * Module pur ; dates en ISO.
 */
import { dateFr } from "@/lib/format/premier-du-mois";

export type MetaExpiry = { all: string | null; instagram: string | null };
export type MetaRenewal = { until: string; expired: boolean; what: string };

/** Prévenu deux semaines avant : le temps que la bonne personne ouvre Facebook. */
export const RENEW_NOTICE_DAYS = 14;

/** Accès qui se termine bientôt ou déjà terminé, le plus proche d'abord ; null : rien à faire, ou date inconnue. */
export function metaRenewal(expiry: unknown, hasInstagram: boolean, now: Date): MetaRenewal | null {
  const e = (expiry ?? {}) as Partial<MetaExpiry>;
  const ends = [
    { until: e.all, what: "Facebook et Instagram" },
    { until: hasInstagram ? e.instagram : null, what: "Instagram" },
  ].filter((x): x is { until: string; what: string } => !!x.until && !Number.isNaN(Date.parse(x.until)));
  const next = ends.sort((a, b) => Date.parse(a.until) - Date.parse(b.until))[0];
  if (!next) return null;
  const left = Date.parse(next.until) - now.getTime();
  return left > RENEW_NOTICE_DAYS * 86_400_000 ? null : { ...next, expired: left <= 0 };
}

const DAY = dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long" });

/** « Accès à Instagram à renouveler avant le 12 mars », la même phrase partout. */
export const renewalText = (r: MetaRenewal) =>
  r.expired
    ? `Accès à ${r.what} terminé depuis le ${DAY.format(new Date(r.until))}`
    : `Accès à ${r.what} à renouveler avant le ${DAY.format(new Date(r.until))}`;
