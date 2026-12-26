/**
 * Objectif annuel de chiffre d'affaires (FIN-BUDGET-003, audit 360° C19-013) : somme des objectifs mensuels saisis.
 * Un mois sans objectif rend l'objectif annuel incomplet : null, jamais une somme partielle présentée comme l'année.
 */
import { D, toDecimal } from "./decimal";

export interface YearGoal {
  /** Objectif des 12 mois, tous établissements ; null s'il manque un mois. */
  target: string | null;
  /** Objectif du 1er janvier à aujourd'hui (mois en cours : part attendue à ce jour) ; null s'il manque un mois écoulé. */
  targetToDate: string | null;
  /** Mois (AAAA-MM) où au moins un établissement n'a pas d'objectif. */
  missingMonths: string[];
}

export function yearGoal(
  rows: readonly { month: string; establishmentId: string; revenueHt: string | null }[],
  establishmentIds: readonly string[],
  year: number,
  today: string,
  /** Part de l'objectif du mois en cours attendue à ce jour, par établissement (C19-267) ; sinon au prorata des jours. */
  shares?: ReadonlyMap<string, D>,
): YearGoal {
  const byKey = new Map(rows.map((r) => [`${r.month.slice(0, 7)}|${r.establishmentId}`, r.revenueHt]));
  const missingMonths: string[] = [];
  let target: D | null = new D(0),
    toDate: D | null = new D(0);
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, "0")}`;
    let total: D | null = establishmentIds.length ? new D(0) : null,
      expected = new D(0);
    for (const id of establishmentIds) {
      const v = byKey.get(`${month}|${id}`);
      total = total && v !== null && v !== undefined ? total.plus(toDecimal(v, "Objectif")) : null;
      expected = expected.plus(new D(v ?? 0).times(shares?.get(id) ?? 0));
    }
    if (total === null) missingMonths.push(month);
    target = target && total ? target.plus(total) : null;
    const current = today.slice(0, 7);
    if (month > current) continue;
    const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
    // Multiplier avant de diviser : aucun arrondi intermédiaire.
    const part: D | null =
      total && month === current ? (shares ? expected : total.times(Number(today.slice(8, 10))).div(days)) : total;
    toDate = toDate && part ? toDate.plus(part) : null;
  }
  const started = today >= `${year}-01-01`;
  return {
    target: target?.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) ?? null,
    targetToDate: started ? (toDate?.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) ?? null) : null,
    missingMonths,
  };
}

/** Réalisé ÷ objectif × 100, une décimale ; null sans objectif ou sans réalisé. */
export function attainmentPct(actual: string | null, target: string | null): string | null {
  if (actual === null || target === null) return null;
  const t = toDecimal(target, "Objectif");
  return t.isZero()
    ? null
    : toDecimal(actual, "Réalisé").times(100).div(t).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1);
}
