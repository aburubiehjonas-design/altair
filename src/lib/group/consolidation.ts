/**
 * Tableau de bord groupe (v0.119) : règles pures, sans base de données.
 * Les valeurs viennent toutes des moteurs des autres modules (résultat estimé, réputation, conformité, alertes) :
 * ce fichier ne fait que les comparer, les classer et les mettre en forme (résumé hebdomadaire).
 */
import { toDecimal, type Figure } from "@/lib/finance";

export type Rank = "best" | "worst";

/**
 * Meilleur et moins bon établissement pour un indicateur : seulement si au moins deux valeurs sont connues et qu'elles
 * diffèrent. Une valeur manquante n'est jamais classée (ni dernière, ni première).
 */
export function rankFlags(
  entries: readonly { id: string; figure: Figure | null | undefined }[],
  lowerIsBetter: boolean,
): Map<string, Rank> {
  const known = entries
    .filter((e) => e.figure && e.figure.value !== null)
    .map((e) => ({ id: e.id, v: toDecimal(e.figure!.value!, e.figure!.label) }));
  const out = new Map<string, Rank>();
  if (known.length < 2) return out;
  const sorted = [...known].sort((a, b) => a.v.comparedTo(b.v));
  const lo = sorted[0]!,
    hi = sorted[sorted.length - 1]!;
  if (lo.v.eq(hi.v)) return out;
  const [best, worst] = lowerIsBetter ? [lo.v, hi.v] : [hi.v, lo.v];
  for (const k of known) {
    if (k.v.eq(best)) out.set(k.id, "best");
    else if (k.v.eq(worst)) out.set(k.id, "worst");
  }
  return out;
}
