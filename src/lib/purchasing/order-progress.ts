/**
 * Progression vers le minimum de commande d'un fournisseur (V2 §6) : la barre passe du rouge au vert à mesure que le panier
 * se remplit. Calcul en décimal (aucun flottant) ; le pourcentage affiché est tronqué (on n'annonce jamais « 100 % » trop tôt).
 */
import { D } from "@/lib/finance";

export type ProgressTone = "danger" | "warning" | "success";
export interface MinimumProgress {
  pct: number;
  missing: string;
  tone: ProgressTone;
}

export function minimumProgress(linesHt: string, minOrderHt: string | null): MinimumProgress | null {
  if (!minOrderHt) return null;
  const min = new D(minOrderHt);
  if (min.lte(0)) return null;
  const total = new D(linesHt);
  const missing = D.max(min.minus(total), 0);
  const pct = Math.min(100, total.div(min).times(100).floor().toNumber());
  return { pct, missing: missing.toString(), tone: missing.isZero() ? "success" : pct >= 50 ? "warning" : "danger" };
}

/** Minutes restantes avant l'heure limite (HH:MM, heure de Paris) ; négatif si passée ; null sans heure limite. */
export function minutesBeforeCutoff(nowHHMM: string, cutoff: string | null): number | null {
  if (!cutoff) return null;
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return m(cutoff) - m(nowHHMM);
}

/** « encore 2 h 15 », « encore 40 min », « heure limite passée ». */
export function cutoffLabel(minutes: number | null): string | null {
  if (minutes === null) return null;
  if (minutes <= 0) return "heure limite passée";
  const h = Math.floor(minutes / 60),
    mn = minutes % 60;
  return `encore ${h ? `${h} h${mn ? ` ${String(mn).padStart(2, "0")}` : ""}` : `${mn} min`}`;
}
