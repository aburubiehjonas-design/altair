/** Suivi de la masse salariale : majorations des heures au-delà du contrat. */
import { D } from "./decimal";
import { premiumSegments } from "./shift-cost";
import { paidLeaveThresholdMinutes } from "@/lib/team/payroll";
import { type TrackingRow, type PayrollTrackingInput, mondayKey } from "./payroll-tracking-commun";
import type { LireLignes } from "./payroll-tracking-lignes";

/** Majorations (FIN-PAYROLL-013) : facteur moyen de chaque ligne selon sa position dans la semaine du salarié. */
export function situerLesHeures(input: PayrollTrackingInput, { today, inWin }: LireLignes) {
  // Majorations (FIN-PAYROLL-013) : facteur moyen de chaque ligne selon sa position dans la semaine du salarié,
  // calculé séparément pour le prévu et pour le réel (ordre : date, puis heure de début). Les lignes hors période des
  // semaines entamées (fournies par le service) servent seulement à situer les heures dans la semaine.
  const factor = new Map<TrackingRow, D>();
  let premiumMinutes = 0;
  const fullPlanned = input.planned.filter((r) => r.minutes > 0),
    fullActual = input.actual.filter((r) => r.date <= today);
  const byWeek = <T extends { employeeId: string; date: string }>(xs: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) {
      const k = `${x.employeeId}|${mondayKey(x.date)}`;
      const g = m.get(k);
      if (g) g.push(x);
      else m.set(k, [x]);
    }
    return m;
  };
  const leaveByWeek = byWeek(input.leaveDays ?? []);
  const elsewhereByWeek = byWeek((input.elsewhere ?? []).filter((x) => x.minutes > 0 && x.date <= today));
  for (const set of [fullPlanned, fullActual] as readonly TrackingRow[][]) {
    const groups = new Map<string, TrackingRow[]>();
    for (const r of set)
      if (r.contractWeeklyMinutes !== undefined && !r.flatRate && r.minutes > 0) {
        const k = `${r.employeeId}|${mondayKey(r.date)}`;
        const g = groups.get(k);
        if (g) g.push(r);
        else groups.set(k, [r]);
      }
    for (const [key, rows] of groups) {
      rows.sort((a, b) =>
        a.date === b.date ? ((a.startTime ?? "") < (b.startTime ?? "") ? -1 : 1) : a.date < b.date ? -1 : 1,
      );
      // Heures faites ailleurs, jour par jour (réel seulement : un planning ailleurs ne déplace pas le seuil).
      const away = new Map<string, number>();
      if (set === fullActual)
        for (const x of elsewhereByWeek.get(key) ?? []) away.set(x.date, (away.get(x.date) ?? 0) + x.minutes);
      let pos = paidLeaveThresholdMinutes(
        rows.at(-1)!.contractWeeklyMinutes ?? null,
        leaveByWeek.get(key) ?? [],
        new Set([...rows.map((r) => r.date), ...away.keys()]),
      );
      for (const r of rows) {
        for (const [d, m] of away)
          if (d < r.date) {
            pos += m;
            away.delete(d);
          }
        // Même jour dans deux établissements : la majoration du jour est partagée au prorata des minutes.
        const span = r.minutes + (away.get(r.date) ?? 0);
        away.delete(r.date);
        let weighted = new D(0),
          premium = 0;
        for (const seg of premiumSegments(pos, pos + span, r.contractWeeklyMinutes ?? null)) {
          weighted = weighted.plus(new D(seg.minutes).times(new D(1).plus(new D(seg.pct).div(100))));
          if (seg.pct !== "0") premium += seg.minutes;
        }
        if (set === fullActual && inWin(r.date)) premiumMinutes += Math.round((premium * r.minutes) / span);
        factor.set(r, weighted.div(span));
        pos += span;
      }
    }
  }

  return { factor, premiumMinutes };
}
export type SituerLesHeures = ReturnType<typeof situerLesHeures>;
