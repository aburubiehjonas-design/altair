/**
 * Pluriels naturels (UX-20, lot 3 UX) : « 1 alerte », « 4 alertes » au lieu de « 4 alerte(s) ».
 * Le nombre s'affiche tel qu'il est donné (déjà mis en forme ou non) ; 0 et 1 restent au singulier (règle française).
 * `many` : forme plurielle quand ajouter « s » à chaque mot ne suffit pas (« journaux », « prix »).
 */
export function pluriel(n: number | string | bigint | null | undefined, one: string, many?: string): string {
  const value =
    typeof n === "number"
      ? n
      : Number(
          String(n ?? "")
            .replace(/[\s  ]/g, "")
            .replace(",", "."),
        );
  const plural = Number.isFinite(value) && Math.abs(value) >= 2;
  return `${typeof n === "number" ? n.toLocaleString("fr-FR") : (n ?? 0)} ${plural ? (many ?? pluralWords(one)) : one}`;
}

/** Le mot seul, accordé au nombre : `${pluriel(n, "facture")} sans montant : ${accord(n, "non comptée")}` (C08-218). */
export function accord(n: number, one: string, many: string = pluralWords(one)): string {
  return Math.abs(n) >= 2 ? many : one;
}

/** « shift validé » → « shifts validés » ; un mot qui finit déjà par s, x ou z ne change pas. */
export function pluralWords(words: string): string {
  return words
    .split(" ")
    .map((w) => (/[sxz]$/i.test(w) || !/[a-zàâçéèêëîïôûùüÿ]$/i.test(w) ? w : `${w}s`))
    .join(" ");
}

/** Jours déjà écrits : « le 05/12 », « les 05/12, 12/12 et 20/12 ». */
export const lesJours = (days: readonly string[]) =>
  days.length > 1 ? `les ${days.slice(0, -1).join(", ")} et ${days.at(-1)}` : `le ${days[0]}`;
