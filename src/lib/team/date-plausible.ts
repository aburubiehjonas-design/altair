/**
 * Année tapée de travers dans un geste RH (C02-308). « 2062 » pour « 2026 » est une vraie date : la prime n'entrait dans aucune
 * paie, le titre de séjour ne sonnait jamais, et rien ne le disait. Chaque geste donne le recul et l'avance qui ont un sens.
 */
import type { z } from "zod";
import { jourParis } from "@/lib/format/date-heure";

/** Années acceptées avant et après le jour de référence ; sans `avant`, le passé n'est pas borné. */
export type Marge = { avant?: number; apres: number };

const decale = (jour: string, ans: number) => `${Number(jour.slice(0, 4)) + ans}${jour.slice(4)}`;
const plusDe = (n: number) => (n === 1 ? "plus d'un an" : `plus de ${n} ans`);

/** L'erreur à afficher, ou `null`. `v` : un jour (AAAA-MM-JJ) ou un mois (AAAA-MM). */
export function anneeInvraisemblable(v: string | null | undefined, marge: Marge, today = jourParis(new Date())) {
  if (!v) return null;
  const ref = today.slice(0, v.length);
  const ecrit = v.split("-").reverse().join("/");
  const quoi = v.length === 7 ? `Le mois ${ecrit}` : `Le ${ecrit}`;
  if (v > decale(ref, marge.apres)) return `${quoi} est dans ${plusDe(marge.apres)} : vérifiez l'année.`;
  if (marge.avant !== undefined && v < decale(ref, -marge.avant))
    return `${quoi} remonte à ${plusDe(marge.avant)} : vérifiez l'année.`;
  return null;
}

/** La même règle pour une case d'un schéma : `isoDate.superRefine(anneePlausible({ avant: 3, apres: 1 }))`. */
export const anneePlausible = (marge: Marge) => (v: string | null, ctx: z.RefinementCtx) => {
  const message = anneeInvraisemblable(v, marge);
  if (message) ctx.addIssue({ code: "custom", message });
};
