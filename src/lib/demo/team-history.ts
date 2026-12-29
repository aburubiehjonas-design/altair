/**
 * Démonstration RH (audit RH et Planning du 21/12, lot 5, RH-10) : trois semaines passées pour que RH, planning, pointeuse,
 * fin de mois et Mon espace montrent de vrais chiffres. Données 100 % fictives, uniquement dans l'organisation de démo
 * (`is_demo = true`, scripts/seed-demo.ts), saisies par les vrais services (publication, validation, pointages corrigés).
 *  - il y a 3 et 2 semaines : planning publié, services validés (quelques minutes de plus ou de moins que prévu) ;
 *  - semaine dernière : planning publié et pointé, pas encore validé (ce que le responsable a à confirmer) ;
 *  - un congé payé, un arrêt maladie et un retard, pour que les absences et l'émargement ne soient pas vides.
 */
import type { AccessContext } from "@/lib/auth/permissions";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { addManualEvent } from "@/lib/services/team/clock-corrections";

export interface DemoScheduled {
  id: string;
  establishmentId: string;
  team: string;
  firstName: string;
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const shiftTime = (hhmm: string, delta: number) => {
  const m = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + delta;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/**
 * `monday` : lundi de la semaine en cours ; `skipDays` : journées déjà pointées par la démo (jamais deux fois le même jour).
 */
export async function seedDemoTeamHistory(
  ctx: AccessContext,
  people: readonly DemoScheduled[],
  monday: string,
  skipDays: readonly string[],
) {
  const establishments = [...new Set(people.map((p) => p.establishmentId))];
  for (const back of [3, 2, 1]) {
    const m = addDays(monday, -7 * back);
    for (const [i, p] of people.entries()) {
      for (let d = 1; d <= 5; d++) {
        const date = addDays(m, d);
        // Congé payé d'Alex il y a 3 semaines (mardi-mercredi), arrêt maladie du 2e salarié la semaine dernière (jeudi).
        if (back === 3 && p.firstName === "Alex" && d <= 2) {
          await setAbsence(ctx, { employeeId: p.id, date, kind: "conge_paye" });
          continue;
        }
        if (back === 1 && i === 1 && d === 3) {
          await setAbsence(ctx, { employeeId: p.id, date, kind: "maladie", note: "Arrêt de démonstration" });
          continue;
        }
        const morning =
          p.team === "Salle" ? { startTime: "11:00", endTime: "15:00" } : { startTime: "10:00", endTime: "14:30" };
        const services = [
          { ...morning, tag: "Matin" },
          { startTime: "18:30", endTime: p.team === "Salle" ? "23:00" : "22:30", tag: "Fermeture" },
        ];
        // Écarts fictifs déterministes : un retard de 12 min le mardi pour le premier salarié, des fins un peu décalées.
        const lateIn = d === 1 && i === 0 ? 12 : 0;
        const endDelta = ((i + d + back) % 3) * 5 - 5;
        for (const [k, s] of services.entries()) {
          const shift = await createShift(ctx, {
            establishmentId: p.establishmentId,
            employeeId: p.id,
            date,
            team: p.team,
            ...s,
          });
          if (back >= 2)
            await validateShift(ctx, shift.id, {
              actualStart: k === 0 ? shiftTime(s.startTime, lateIn) : s.startTime,
              actualEnd: shiftTime(s.endTime, endDelta),
            });
          else if (!skipDays.includes(date)) {
            for (const [kind, time] of [
              ["in", k === 0 ? shiftTime(s.startTime, lateIn - 2) : shiftTime(s.startTime, -3)],
              ["out", shiftTime(s.endTime, endDelta)],
            ] as const)
              await addManualEvent(ctx, {
                employeeId: p.id,
                kind,
                day: date,
                time,
                reason: "Pointage de démonstration",
              });
          }
        }
      }
      await setAbsence(ctx, { employeeId: p.id, date: m, kind: "repos_hebdo" });
      await setAbsence(ctx, { employeeId: p.id, date: addDays(m, 6), kind: "repos_hebdo" });
    }
    for (const e of establishments) await setWeekPublished(ctx, e, m, true);
  }
}
