import { MONTH_KEY } from "@/lib/web/params";

/** Choix d'un mois par deux listes, quand le navigateur n'a pas de champ « mois » (Firefox, Safari sur ordinateur). */
export const MOIS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
] as const;

/** « AAAA-MM », ou "" tant que les deux listes ne sont pas remplies. */
export function moisChoisi(annee: string, mois: string): string {
  const v = `${annee}-${mois}`;
  return MONTH_KEY.test(v) ? v : "";
}

/** Années de la liste, de la plus récente à la plus ancienne : 10 ans en arrière, 2 ans en avant, bornes et valeur comprises. */
export function anneesProposees(valeur = "", min = "", max = "", ici = new Date().getFullYear()): string[] {
  const an = (v: string) => (/^\d{4}/.test(v) ? Number(v.slice(0, 4)) : null);
  const bas = an(min) ?? ici - 10;
  const haut = an(max) ?? ici + 2;
  const v = an(valeur);
  const annees = new Set<number>(v === null ? [] : [v]);
  for (let a = Math.min(haut, bas + 200); a >= bas; a--) annees.add(a);
  return [...annees].sort((a, b) => b - a).map(String);
}
