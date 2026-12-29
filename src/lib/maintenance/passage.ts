/** Rendez-vous d'un dépanneur (audit 360°, chantier 06, tours 76 et 77) : règles pures, sans base de données. */
import { frDate } from "@/lib/format/date-heure";
import { addDays } from "@/lib/team/planning";

/** « jeudi 31/12/2026 » : le jour de la semaine se retient mieux qu'une date seule. */
export const dayWords = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${d.toLocaleDateString("fr-FR", { weekday: "long", timeZone: "Europe/Paris" })} ${frDate(d)}`;
};

/** Une nouvelle de panne telle qu'elle se lit, avec le passage qu'elle annonce ou annule. */
export function newsText(n: { text: string; visitOn?: string | null }): string {
  const visit =
    n.visitOn === undefined ? "" : n.visitOn ? `Passage prévu ${dayWords(n.visitOn)}` : "Passage prévu annulé";
  return [visit, n.text].filter(Boolean).join(" : ");
}

/** Jour passé, rien de noté : la direction le note ; l'équipe, qui ne peut pas, lit qu'il reste à confirmer (C06-457). */
export const pastVisitText = (canNote: boolean) => (canNote ? "à noter" : "à confirmer");

/** Nouvelles d'une panne, la plus récente d'abord : un jour donné avant un autre est remplacé (C06-458). */
export const withReplaced = <N extends { visitOn?: string | null }>(
  notes: readonly N[],
): (N & { replaced: boolean })[] =>
  notes.map((n, i) => ({ ...n, replaced: !!n.visitOn && notes.slice(0, i).some((x) => x.visitOn !== undefined) }));

export type VisitMoment = "passe" | "proche" | "prevu";
/** Passé et pas encore noté, aujourd'hui ou demain, ou plus tard. */
export const visitMoment = (on: string, today: string): VisitMoment =>
  on < today ? "passe" : on <= addDays(today, 1) ? "proche" : "prevu";
