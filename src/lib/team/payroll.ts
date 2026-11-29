/**
 * Éléments variables de paie (préparation pour le cabinet) : heures par semaine, heures complémentaires
 * et supplémentaires par tranche de majoration de la convention HCR (IDCC 1979, avenant n° 2 du 5 février 2007) :
 * de la 36e à la 39e heure +10 %, de la 40e à la 43e +20 %, à partir de la 44e +50 %.
 * C'est une aide à la saisie : le bulletin reste établi par le cabinet de paie (contingent, repos compensateur,
 * modulation, cadres au forfait et temps partiel aménagé ne sont pas traités).
 */
export const LEGAL_WEEK_MIN = 35 * 60;

export type WeekSplit = {
  /** Temps partiel : heures au-delà du contrat, jusqu'à 35 h. */
  complementary: number;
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
  return { complementary, ot10: band(35 * 60, 39 * 60), ot20: band(39 * 60, 43 * 60), ot50: Math.max(0, w - 43 * 60) };
}

export const addSplits = (a: WeekSplit, b: WeekSplit): WeekSplit => ({
  complementary: a.complementary + b.complementary, ot10: a.ot10 + b.ot10, ot20: a.ot20 + b.ot20, ot50: a.ot50 + b.ot50,
});
export const EMPTY_SPLIT: WeekSplit = { complementary: 0, ot10: 0, ot20: 0, ot50: 0 };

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
