/**
 * Éléments variables de paie (préparation pour le cabinet) : heures par semaine, heures complémentaires
 * et supplémentaires par tranche de majoration de la convention HCR (IDCC 1979, avenant n° 2 du 5 février 2007) :
 * de la 36e à la 39e heure +10 %, de la 40e à la 43e +20 %, à partir de la 44e +50 %.
 * C'est une aide à la saisie : le bulletin reste établi par le cabinet de paie (contingent, repos compensateur,
 * modulation, cadres au forfait et temps partiel aménagé ne sont pas traités).
 */
export const LEGAL_WEEK_MIN = 35 * 60;

export type WeekSplit = {
  /** Temps partiel : heures au-delà du contrat, jusqu'à 35 h (total de comp10 + comp25). */
  complementary: number;
  /** Complémentaires jusqu'au dixième de la durée du contrat (+10 %). */
  comp10: number;
  /** Complémentaires au-delà du dixième (+25 %). */
  comp25: number;
  /** 36e à 39e heure (+10 %). */
  ot10: number;
  /** 40e à 43e heure (+20 %). */
  ot20: number;
  /** 44e heure et au-delà (+50 %). */
  ot50: number;
};

/** Répartit les minutes travaillées d'une semaine. `contractMin` null (extra) : pas d'heures complémentaires. */
export function splitWeek(workedMin: number, contractMin: number | null): WeekSplit {
  const w = Math.max(0, Math.round(workedMin));
  const band = (from: number, to: number) => Math.max(0, Math.min(w, to) - from);
  const complementary = contractMin !== null && contractMin < LEGAL_WEEK_MIN ? Math.max(0, Math.min(w, LEGAL_WEEK_MIN) - contractMin) : 0;
  // FIN-012 : complémentaires majorées de 10 % jusqu'au dixième du contrat, de 25 % au-delà (art. L3123-29 du Code du travail).
  const comp10 = contractMin !== null ? Math.min(complementary, Math.floor(contractMin / 10)) : 0;
  return { complementary, comp10, comp25: complementary - comp10, ot10: band(35 * 60, 39 * 60), ot20: band(39 * 60, 43 * 60), ot50: Math.max(0, w - 43 * 60) };
}

export const addSplits = (a: WeekSplit, b: WeekSplit): WeekSplit => ({
  complementary: a.complementary + b.complementary, comp10: a.comp10 + b.comp10, comp25: a.comp25 + b.comp25, ot10: a.ot10 + b.ot10, ot20: a.ot20 + b.ot20, ot50: a.ot50 + b.ot50,
});
const subSplits = (a: WeekSplit, b: WeekSplit): WeekSplit => ({
  complementary: a.complementary - b.complementary, comp10: a.comp10 - b.comp10, comp25: a.comp25 - b.comp25, ot10: a.ot10 - b.ot10, ot20: a.ot20 - b.ot20, ot50: a.ot50 - b.ot50,
});
export const EMPTY_SPLIT: WeekSplit = { complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 };

/**
 * FIN-012 : une semaine travaillée dans plusieurs établissements de la même société est décomptée en entier ; les heures
 * majorées reviennent à l'établissement où elles ont été faites, dans l'ordre des jours (la 36e heure est celle du jour
 * où le cumul de la semaine dépasse 35 h). Renvoie la part de chaque établissement.
 */
export function splitWeekAcross(days: readonly { date: string; establishmentId: string; minutes: number }[], contractMin: number | null): Map<string, WeekSplit> {
  const out = new Map<string, WeekSplit>();
  let cum = 0;
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date) || a.establishmentId.localeCompare(b.establishmentId))) {
    const m = Math.max(0, Math.round(d.minutes));
    const part = subSplits(splitWeek(cum + m, contractMin), splitWeek(cum, contractMin));
    out.set(d.establishmentId, addSplits(out.get(d.establishmentId) ?? EMPTY_SPLIT, part));
    cum += m;
  }
  return out;
}

/** Lundis des semaines rattachées au mois : celles dont le lundi tombe dans le mois (règle affichée à l'écran). */
export function mondaysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 1) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** « 7,50 » : minutes en heures décimales, à la française (pour le cabinet). */
export const decimalHours = (min: number) => (Math.round((min / 60) * 100) / 100).toFixed(2).replace(".", ",");
