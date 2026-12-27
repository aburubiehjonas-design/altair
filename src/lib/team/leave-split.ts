/**
 * Jours de fractionnement (C. trav. art. L3141-23, C02-225). Quand le salarié prend au moins 12 jours ouvrables de suite entre
 * le 1er mai et le 31 octobre, puis une partie du reste de son congé principal entre le 1er novembre et le 30 avril, il gagne
 * 1 jour (3 à 5 jours pris) ou 2 jours (6 et plus). La 5e semaine ne compte pas. La convention HCR n'a pas de règle propre ; un
 * accord d'entreprise ou une renonciation claire du salarié peuvent les écarter. ALTAIR le signale et n'ajoute rien au solde.
 * Source : Code du travail numérique, fiche Hôtels, cafés, restaurants (1979), lue le 26/12/2026. Module pur.
 */
import { D } from "@/lib/finance/decimal";
import { addDays } from "@/lib/team/planning";
import { cpDayValue, type LeaveAbsence, type LeaveAdjustment, type LeaveUnit } from "@/lib/team/leave";

/** Congé principal : 24 jours ouvrables, sans la 5e semaine. */
const MAIN_LEAVE = new D(24);
const LONG_LEAVE = new D(12);

export interface SplitLeave {
  /** Jours ouvrables en plus : 1 ou 2. */
  extra: 1 | 2;
  /** Congé principal pris (ou posé) entre ces deux dates, en jours ouvrables. */
  winter: string;
  from: string;
  to: string;
}

/** Jours ouvrables du plus long congé : les repos posés autour des jours de congé et les coupures de 3 jours au plus en font partie. */
function longestLeave(leave: readonly string[], rests: ReadonlySet<string>, end: string): D {
  let best = new D(0);
  const close = (from: string, last: string) => {
    let to = last;
    while (addDays(to, 1) <= end && rests.has(addDays(to, 1))) to = addDays(to, 1);
    let n = new D(0);
    for (let d = from; d <= to; d = addDays(d, 1))
      n = n.plus(cpDayValue({ date: d, kind: "conge_paye", part: "journee" }, "ouvrables"));
    best = D.max(best, n);
  };
  let from = leave[0],
    last = leave[0];
  for (const d of leave.slice(1)) {
    if (addDays(last!, 4) <= d) {
      close(from!, last!);
      from = d;
    }
    last = d;
  }
  if (from && last) close(from, last);
  return best;
}

/** Plus long congé pris ou posé entre ces deux dates, en jours ouvrables. */
function longestBetween(absences: readonly LeaveAbsence[], p: { from: string; to: string }): D {
  const whole = absences
    .filter((a) => a.kind === "conge_paye" && a.part === "journee" && a.date >= p.from && a.date <= p.to)
    .map((a) => a.date)
    .sort();
  const rests = new Set(absences.filter((a) => a.kind === "repos_hebdo" || a.kind === "ferie").map((a) => a.date));
  return longestLeave(whole, rests, p.to);
}

/**
 * Deux semaines de suite à prévoir (L3141-18 et L3141-19, lus le 27/12/2026 ; C02-243) : un congé de 12 jours ouvrables ou
 * moins se prend en une fois, un congé plus long garde une partie d'au moins 12 jours ouvrables de suite. Rappelé d'août à
 * octobre, avant la fin de la période légale, si aucun congé pris ou posé n'atteint cette durée et s'il en reste assez.
 */
export function longLeaveMissing(input: {
  absences: readonly LeaveAbsence[];
  unit: LeaveUnit;
  today: string;
  /** Jours acquis avant le 1er juin et pas encore pris. */
  left: string;
}): boolean {
  if (!["08", "09", "10"].includes(input.today.slice(5, 7))) return false;
  const left = input.unit === "ouvres" ? new D(input.left).times(6).div(5) : new D(input.left);
  if (left.lt(LONG_LEAVE)) return false;
  const year = input.today.slice(0, 4);
  return longestBetween(input.absences, { from: `${year}-05-01`, to: `${year}-10-31` }).lt(LONG_LEAVE);
}

export function splitLeave(input: {
  absences: readonly LeaveAbsence[];
  adjustments: readonly LeaveAdjustment[];
  unit: LeaveUnit;
  today: string;
}): SplitLeave | null {
  const { absences, unit, today } = input;
  const year = Number(today.slice(0, 4)) - (today.slice(5, 7) >= "11" ? 0 : 1);
  const summer = { from: `${year}-05-01`, to: `${year}-10-31` },
    winter = { from: `${year}-11-01`, to: `${year + 1}-04-30` };
  // Une reprise motivée « fractionnement » : les jours sont déjà ajoutés.
  if (
    input.adjustments.some(
      (a) => a.date >= winter.from && a.date < `${year + 1}-11-01` && /fractionnement/i.test(a.reason ?? ""),
    )
  )
    return null;
  const leave = absences.filter((a) => a.kind === "conge_paye");
  const taken = (p: { from: string; to: string }) => {
    const days = leave
      .filter((a) => a.date >= p.from && a.date <= p.to)
      .reduce((t, a) => t.plus(cpDayValue(a, unit)), new D(0));
    return unit === "ouvres" ? days.times(6).div(5) : days;
  };
  if (longestBetween(absences, summer).lt(LONG_LEAVE)) return null;
  const left = D.max(MAIN_LEAVE.minus(taken(summer)), 0);
  const main = D.min(taken(winter), left);
  if (main.lt(3)) return null;
  return { extra: main.lt(6) ? 1 : 2, winter: main.toFixed(2), ...winter };
}
