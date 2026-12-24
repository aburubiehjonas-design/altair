/**
 * Ventes qui s'arrêtent avant la fin d'une période (C19-124, C19-125) : combien de jours d'ouverture n'ont rien reçu. Module
 * pur ; l'accueil garde sa propre règle (`lateSales`), qui ne dit que « en retard ou non ».
 */
import type { DailyActual, Period } from "@/lib/finance";
import { weekdayOf } from "@/lib/finance/forecast";
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { closedWeekdays } from "@/lib/home/figures";
import { addDaysIso } from "@/lib/reports/period";

export interface LateSales {
  id: string;
  /** Dernier jour de vente reçu. */
  until: string;
  /** Jours d'ouverture habituels sans vente depuis, jusqu'à la fin de la période. */
  missing: number;
}

/**
 * Jours de fermeture habituels, jours fériés et fermetures notées écartés. Des ventes après la période : c'était une
 * fermeture, rien ne manque. Un restaurant sans aucune vente lue n'est pas compté (son chiffre d'affaires est « manquant »).
 */
export function missingSales(
  rows: readonly DailyActual[],
  establishmentIds: readonly string[],
  period: Period,
  noted: readonly { establishmentId: string; date: string }[],
): LateSales[] {
  const off = new Set(noted.map((n) => `${n.establishmentId}|${n.date}`));
  return establishmentIds.flatMap((id) => {
    const until = rows.reduce<string | null>(
      (a, r) => (r.establishmentId === id && (!a || r.date > a) ? r.date : a),
      null,
    );
    if (!until || until >= period.to) return [];
    const closed = closedWeekdays(rows, id, addDaysIso(until, 1));
    let missing = 0;
    for (let d = [addDaysIso(until, 1), period.from].sort()[1]!; d <= period.to; d = addDaysIso(d, 1))
      if (!closed.has(weekdayOf(d)) && !off.has(`${id}|${d}`) && !publicHolidayOn(d)) missing++;
    return missing ? [{ id, until, missing }] : [];
  });
}

/** Phrase de l'alerte ; null sous deux jours d'ouverture sans vente (l'import de la veille arrive souvent le matin). */
export function lateSalesNotice(late: readonly LateSales[], names: ReadonlyMap<string, string>): string | null {
  const shown = late.filter((l) => l.missing >= 2);
  if (!shown.length) return null;
  return shown
    .map((l) => {
      const name = names.size > 1 ? names.get(l.id) : null;
      return `${name ? `${name} : dernière` : "Dernière"} vente reçue le ${l.until.split("-").reverse().join("/")}, ${l.missing} jours d'ouverture sans vente depuis.`;
    })
    .join(" ");
}
