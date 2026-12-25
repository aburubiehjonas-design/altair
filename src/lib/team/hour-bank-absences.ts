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

/**
 * Heures dues sur une semaine, jour par jour : un avenant qui commence en milieu de semaine compte chaque jour avec son
 * contrat (audit 360°, C02-027). `weeklyMinutes` d'un jour : minutes hebdomadaires du contrat en vigueur ce jour-là, `null` si
 * le contrat n'a pas de durée, `undefined` sans contrat.
 */
export function contractWeek(days: readonly { date: string; weeklyMinutes: number | null | undefined }[]) {
  const known = days.filter((d) => typeof d.weeklyMinutes === "number");
  const weeklyOn = new Map(known.map((d) => [d.date, d.weeklyMinutes as number]));
  return {
    /** Base de la semaine : 1/7 de la durée hebdomadaire par jour couvert ; null si aucun jour n'a de durée connue. */
    base: known.length ? Math.round(known.reduce((t, d) => t + (d.weeklyMinutes as number), 0) / 7) : null,
    /** Minutes créditées pour les dixièmes de semaine d'une absence (`paidAbsenceTenths`), non arrondies ; 0 hors contrat. */
    credit: (date: string, tenths: number) => ((weeklyOn.get(date) ?? 0) * tenths) / 10,
    /** Jours sous un contrat sans durée (extra) : ni base ni heures à compter. */
    unknown: new Set(days.filter((d) => d.weeklyMinutes === null).map((d) => d.date)),
  };
}

/**
 * Durée hebdomadaire qui sert de seuil aux heures complémentaires et supplémentaires d'une semaine (C02-182). Un avenant
 * commencé en milieu de semaine comptait pour la semaine entière : passé de 39 h à 24 h le jeudi, un salarié avait des heures
 * complémentaires dès la 25e heure. La semaine suit alors le contrat de chaque jour, comme la bande d'heures (`contractWeek`).
 * `weekly` : du lundi au dimanche. Même durée toute la semaine, embauche, départ ou contrat sans durée : null, rien ne change.
 */
export function mixedWeekMinutes(weekly: readonly (number | null | undefined)[]): number | null {
  if (weekly.length !== 7 || !weekly.every((m) => typeof m === "number") || new Set(weekly).size < 2) return null;
  return Math.round((weekly as number[]).reduce((t, m) => t + m, 0) / 7);
}
