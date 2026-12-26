/**
 * Visite médicale de reprise (C. trav. art. R4624-31, C02-224) : obligatoire au retour d'un congé de maternité, d'une absence
 * pour maladie professionnelle (toute durée), d'au moins 30 jours pour accident du travail et d'au moins 60 jours pour maladie
 * ou accident non professionnel. L'employeur la demande ; elle se passe dans les 8 jours qui suivent la reprise.
 * Source : fiche Service-Public « Un salarié doit-il passer une visite médicale après un arrêt de travail ? », lue le 26/12/2026
 * sur le Code du travail numérique. Module pur.
 */
import { ABSENT_ALL_DAY_KINDS, addDays } from "@/lib/team/planning";
import type { LeaveAbsence } from "@/lib/team/leave";

const LONG_ABSENCE: ReadonlySet<string> = new Set([
  "maladie",
  "accident_trajet",
  "accident_travail",
  "maladie_pro",
  "conge_maternite",
]);
/** Quelle que soit la durée de l'absence. */
const ALWAYS: ReadonlySet<string> = new Set(["maladie_pro", "conge_maternite"]);
export const WORK_ACCIDENT_DAYS = 30;
export const SICK_DAYS = 60;
/** Délai pour passer la visite après la reprise, et avance avec laquelle elle est rappelée. */
export const RETURN_VISIT_DAYS = 8;
/** Une visite de pré-reprise des 30 jours d'avant peut dispenser de la visite de reprise (arrêts depuis le 15/06/2026). */
const PRE_RETURN_DAYS = 30;

export interface ReturnVisit {
  returnOn: string;
  /** Dernier jour pour la passer. */
  before: string;
}

const spanDays = (days: readonly string[]) =>
  days.length ? Math.round((Date.parse(days.at(-1)!) - Date.parse(days[0]!)) / 86_400_000) + 1 : 0;

/**
 * Dernière absence qui impose une visite de reprise encore à passer. Les jours d'absence séparés de 3 jours au plus (repos de la
 * semaine) forment une seule absence, comme pour le retour d'arrêt. Des congés ou repos posés juste après retardent la reprise.
 */
export function returnVisitDue(
  absences: readonly LeaveAbsence[],
  opts: { today: string; since: string; lastVisit: string | null; nextVisit: string | null },
): ReturnVisit | null {
  const { today, since, lastVisit, nextVisit } = opts;
  const byDay = new Map<string, Set<string>>();
  for (const a of absences)
    if (a.part === "journee") byDay.set(a.date, (byDay.get(a.date) ?? new Set<string>()).add(a.kind));
  const isLong = (d: string, kinds: ReadonlySet<string>) => [...(byDay.get(d) ?? [])].some((k) => kinds.has(k));
  const blocks: string[][] = [];
  for (const d of [...byDay.keys()].filter((x) => isLong(x, LONG_ABSENCE)).sort()) {
    const last = blocks.at(-1);
    if (last && addDays(last.at(-1)!, 4) > d) last.push(d);
    else blocks.push([d]);
  }
  for (const block of blocks.reverse()) {
    const due =
      block.some((d) => isLong(d, ALWAYS)) ||
      spanDays(block.filter((d) => isLong(d, new Set(["accident_travail"])))) >= WORK_ACCIDENT_DAYS ||
      spanDays(block) >= SICK_DAYS;
    if (!due) continue;
    let returnOn = addDays(block.at(-1)!, 1);
    while (isLong(returnOn, ABSENT_ALL_DAY_KINDS) || isLong(returnOn, new Set(["repos_hebdo"])))
      returnOn = addDays(returnOn, 1);
    // Retour encore lointain (l'arrêt peut être prolongé), ou d'un contrat précédent : rien à demander.
    if (returnOn > addDays(today, RETURN_VISIT_DAYS)) continue;
    if (returnOn <= since) return null;
    const from = addDays(returnOn, -PRE_RETURN_DAYS);
    if (lastVisit && lastVisit >= from && lastVisit > block[0]!) return null;
    const before = addDays(returnOn, RETURN_VISIT_DAYS);
    // Rendez-vous déjà pris dans le délai : la date saisie est suivie comme les autres visites.
    if (nextVisit && nextVisit >= returnOn && nextVisit <= before) return null;
    return { returnOn, before };
  }
  return null;
}
