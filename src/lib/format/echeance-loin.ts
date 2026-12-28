import { addMonthsClamped } from "@/lib/finance/recurrence";

/** La plus longue périodicité suivie ici est de dix ans (révision d'un extincteur). */
const MAX_YEARS = 10;

/**
 * Année mal tapée, « 2072 » pour « 2027 » (C06-344) : la date était acceptée et le rappel du contrôle ne venait plus jamais. Rend la
 * phrase à montrer, ou `null` si la date est plausible.
 */
export function yearTooFar(from: string, on: string | null | undefined, years = MAX_YEARS): string | null {
  if (!on || on <= addMonthsClamped(from, years * 12)) return null;
  return `Vérifiez l'année : le ${on.split("-").reverse().join("/")} est trop loin (${years === 1 ? "un an" : `${years} ans`} au plus). Le rappel ne viendrait pas.`;
}

/**
 * Année mal tapée dans l'autre sens, « 2016 » pour « 2026 » (C06-360) : la ligne était dite ajoutée alors que le contrôle restait à
 * refaire. Une vieille date reste permise, on recopie parfois un ancien registre : la personne est seulement prévenue.
 */
export function dueAlready(next: readonly (string | null | undefined)[], today: string): string {
  const past = next.filter((d): d is string => !!d && d < today).sort();
  return past.length
    ? ` Attention, la prochaine date est déjà passée (${past[0]!.split("-").reverse().join("/")}) : vérifiez l'année.`
    : "";
}
