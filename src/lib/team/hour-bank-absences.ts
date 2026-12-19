/**
 * Absences qui dispensent des heures dans la bande d'heures (RH-03, v0.542). Un congé ou un arrêt est posé sur tous les jours du calendrier
 * et remplace les repos hebdomadaires : chaque jour ne vaut 1/5 de la semaine du contrat que dans la limite de 5 jours
 * par semaine, jamais le dimanche. Une semaine complète de congé vaut donc exactement la semaine du contrat.
 */
export type PaidAbsenceDay = { date: string; part: string };

/** Dixièmes de semaine crédités par jour (journée = 2, demi-journée = 1), plafond 10 par semaine, dimanche exclu. */
export function paidAbsenceTenths(days: readonly PaidAbsenceDay[]): Map<string, number> {
  const out = new Map<string, number>();
  let left = 10;
  for (const a of [...days].sort((x, y) => x.date.localeCompare(y.date))) {
    if (new Date(`${a.date}T00:00:00Z`).getUTCDay() === 0) continue;
    const t = Math.min(left, a.part === "journee" ? 2 : 1);
    if (t <= 0) continue;
    out.set(a.date, (out.get(a.date) ?? 0) + t);
    left -= t;
  }
  return out;
}
