import type { Figure } from "@/lib/finance/data-status";
import { countFigure, missingFigure, percentFigure, type FigureOpts } from "@/lib/reports/closing";
import { sourceLabel, type reviewStats } from "./rules";

type Stats = ReturnType<typeof reviewStats>;

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Note sur 5 déjà calculée en décimal exact (chaîne « 4.3 ») ; absente = « Donnée manquante ». */
function averageFigure(key: string, label: string, value: string | null, o: FigureOpts): Figure {
  const base = missingFigure(key, label, "count", o.missingReason ?? "Aucun avis sur la période.", o);
  return value === null
    ? base
    : { ...base, value, status: "real_unvalidated", reliability: "high", warnings: o.warnings ?? [] };
}

/**
 * Les 4 chiffres du haut de la page Avis (audit Marketing MK-19) : chacun porte sa source (les avis enregistrés
 * dans ALTAIR, plateformes comprises), sa formule et sa période.
 */
export function reviewFigures(stats: Stats, today: string, isDemo: boolean) {
  const platforms = stats.bySource.map((s) => sourceLabel(s.source));
  const sources = [`Avis enregistrés dans ALTAIR${platforms.length ? ` (${platforms.join(", ")})` : ""}`];
  const all: FigureOpts = {
    period: { from: stats.firstReviewedOn ?? today, to: today },
    formula: "",
    sources,
    isDemo,
    missingReason: "Aucun avis enregistré.",
  };
  const p90 = { from: addDays(today, -89), to: today };
  const replied = stats.count - stats.unanswered;
  return {
    average: averageFigure("reviews.average", "Note moyenne, tous sites (sur 5)", stats.average, {
      ...all,
      formula: "Somme des notes ÷ nombre d'avis, toutes plateformes",
    }),
    average90: averageFigure("reviews.average90", "Note des 90 derniers jours (sur 5)", stats.average90, {
      ...all,
      period: p90,
      formula: "Somme des notes des 90 derniers jours ÷ nombre d'avis de ces 90 jours",
      missingReason: "Aucun avis ces 90 derniers jours.",
    }),
    responseRate: percentFigure("reviews.response_rate", "Taux de réponse", replied, stats.count, {
      ...all,
      formula: "Avis avec une réponse ÷ tous les avis × 100",
    }),
    lateNegative: countFigure("reviews.late_negative", "Avis négatifs en attente", stats.lateNegative, {
      ...all,
      formula: "Avis à 1 ou 2 ★ sans réponse, reçus il y a plus de 2 jours",
    }),
  };
}
