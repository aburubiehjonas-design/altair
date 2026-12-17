/**
 * Contrôle qualité par plat (v0.162) : règles pures.
 * Le grammage est conforme si le poids pesé reste dans la tolérance autour du poids de la fiche (5 % par défaut,
 * réglable par plat) ; le dressage est jugé à l'œil par la personne au passe (conforme ou non, avec photo).
 */
export const DEFAULT_TOLERANCE_PCT = 5;

export type WeightVerdict = "conforme" | "trop_leger" | "trop_lourd" | "sans_cible" | "non_pese";

/** Écart en grammes et en pour mille (entiers : aucun flottant), verdict sur le grammage. */
export function weightVerdict(
  weightG: number | null,
  targetG: number | null,
  tolerancePct: number | null,
): { verdict: WeightVerdict; deltaG: number | null; deltaPermille: number | null } {
  if (weightG === null) return { verdict: "non_pese", deltaG: null, deltaPermille: null };
  if (targetG === null) return { verdict: "sans_cible", deltaG: null, deltaPermille: null };
  const tol = tolerancePct ?? DEFAULT_TOLERANCE_PCT;
  const deltaG = weightG - targetG;
  const deltaPermille = Math.round((deltaG * 1000) / targetG);
  // |écart| × 100 ≤ tolérance × cible, en entiers.
  const ok = Math.abs(deltaG) * 100 <= tol * targetG;
  return { verdict: ok ? "conforme" : deltaG < 0 ? "trop_leger" : "trop_lourd", deltaG, deltaPermille };
}

export const VERDICT_LABEL: Record<WeightVerdict, string> = {
  conforme: "Grammage conforme",
  trop_leger: "Portion trop légère",
  trop_lourd: "Portion trop lourde",
  sans_cible: "Pas de poids cible sur la fiche",
  non_pese: "Non pesé",
};

/** Contrôle conforme : dressage conforme, température conforme si contrôlée, grammage conforme si une cible et une pesée existent. */
export function checkConform(o: {
  verdict: WeightVerdict;
  platingOk: boolean;
  temperatureOk: boolean | null;
}): boolean {
  return (
    o.platingOk &&
    o.temperatureOk !== false &&
    (o.verdict === "conforme" || o.verdict === "sans_cible" || o.verdict === "non_pese")
  );
}

/** Écart en texte : « +12 g (+4,0 %) ». */
export function deltaText(deltaG: number | null, deltaPermille: number | null): string {
  if (deltaG === null || deltaPermille === null) return "—";
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
  const pct = `${Math.floor(Math.abs(deltaPermille) / 10)},${Math.abs(deltaPermille) % 10}`;
  return `${sign(deltaG)}${Math.abs(deltaG)} g (${sign(deltaPermille)}${pct} %)`;
}
