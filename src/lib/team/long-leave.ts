/**
 * Longue absence en cours (appli Planning, tour 188) : arrêt, maternité, congé parental… d'au moins deux semaines, posée au planning
 * et couvrant aujourd'hui. Sert à dire sa reprise au salarié, dont les semaines à venir ne sont pas encore publiées, et à ne plus
 * faire sonner son téléphone pour des semaines où rien ne lui est demandé. Module pur.
 */
import { ABSENT_ALL_DAY_KINDS, addDays, weekDates } from "@/lib/team/planning";

const LONG_KINDS: ReadonlySet<string> = new Set([
  "maladie",
  "maladie_pro",
  "accident_travail",
  "accident_trajet",
  "conge_maternite",
  "conge_paternite",
  "conge_naissance",
  "conge_naissance_supp",
  "conge_adoption",
  "conge_parental",
  "presence_parentale",
  "proche_aidant",
  "sans_solde",
]);
const LONG_DAYS = 14;
/** Repos de la semaine laissés au milieu : même règle que le retour d'arrêt. */
const GAP_DAYS = 3;

export interface LongLeave {
  kind: string;
  from: string;
  to: string;
  /** Premier jour sans absence ni repos posé. */
  returnOn: string;
}

export function longLeaveOn(
  absences: readonly { date: string; kind: string; part: string }[],
  today: string,
): LongLeave | null {
  const full = absences.filter((a) => a.part === "journee").sort((a, b) => (a.date < b.date ? -1 : 1));
  let block: typeof full = [];
  for (const a of full.filter((x) => LONG_KINDS.has(x.kind))) {
    const last = block.at(-1)?.date;
    if (last && a.date > addDays(last, GAP_DAYS + 1)) {
      // Trou après aujourd'hui : l'absence en cours s'arrête là.
      if (last >= today) break;
      block = [];
    }
    block.push(a);
  }
  const from = block[0]?.date,
    to = block.at(-1)?.date;
  if (!from || !to || from > today || to < today || to < addDays(from, LONG_DAYS - 1)) return null;
  const off = new Set(
    full.filter((a) => ABSENT_ALL_DAY_KINDS.has(a.kind) || a.kind === "repos_hebdo").map((a) => a.date),
  );
  let returnOn = addDays(to, 1);
  while (off.has(returnOn)) returnOn = addDays(returnOn, 1);
  return { kind: block.findLast((a) => a.date <= today)!.kind, from, to, returnOn };
}

/** Semaine entière en longue absence, repos compris : rien ne lui est demandé, son téléphone n'a pas à sonner. */
export function weekAway(
  monday: string,
  shifts: readonly unknown[],
  absences: readonly { date: string; kind: string; part: string }[],
): boolean {
  if (shifts.length) return false;
  const kindOf = new Map(absences.filter((a) => a.part === "journee").map((a) => [a.date, a.kind]));
  const kinds = weekDates(monday).map((d) => kindOf.get(d));
  return (
    kinds.some((k) => k && LONG_KINDS.has(k)) && kinds.every((k) => k && (LONG_KINDS.has(k) || k === "repos_hebdo"))
  );
}
