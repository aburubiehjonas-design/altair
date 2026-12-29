import { expect, it } from "vitest";
import { compareWithPlan, lateLabel, planGaps } from "@/lib/team/clock";
import { emargementStatus } from "@/lib/team/emargement";

// Appli Pointeuse, tour 21 : service de 21 h à 7 h, la journée de pointage tourne à 5 h.
const D = "2026-11-24";
const nuit = { id: "x", startTime: "21:00", endTime: "07:00", breakMinutes: 0 };
const le25 = (h: string) => new Date(`2026-11-25T${h}:00+01:00`);
const label = (h: string, shift = nuit) => lateLabel(planGaps([shift], [], le25(h), D));
const ligne = (h: string, shift = nuit) =>
  emargementStatus({ shift, validated: false, noShow: false, sessions: [], day: D, today: "2026-11-25", now: le25(h) });

it("reste « En retard » après 5 h tant que le service de nuit n'est pas fini", () => {
  expect([label("05:01"), label("06:59")]).toEqual(["En retard", "En retard"]);
  expect([ligne("05:01"), ligne("06:59")]).toEqual(["en_retard", "en_retard"]);
});

it("devient « Pas pointé » et « À traiter » à la fin prévue", () => {
  expect([label("07:00"), label("12:00")]).toEqual(["Pas pointé", "Pas pointé"]);
  expect([ligne("07:00"), ligne("12:00")]).toEqual(["a_traiter", "a_traiter"]);
});

it("ne change rien à un service fini avant 5 h, ni aux jours plus anciens", () => {
  const soir = { ...nuit, endTime: "02:00" };
  expect([label("05:01", soir), ligne("05:01", soir)]).toEqual(["Pas pointé", "a_traiter"]);
  expect(planGaps([nuit], [], new Date("2026-11-26T05:30:00+01:00"), D).nowMinutes).toBe(Infinity);
});

it("un départ pas encore pointé n'est pas manquant pendant le service", () => {
  const sessions = [{ start: new Date(`${D}T21:00:00+01:00`), end: null, breakMinutes: 0 }];
  const g = planGaps([nuit], sessions as never, le25("05:10"), D);
  expect(g.nowMinutes).toBeLessThan(g.plannedEndMinutes!);
  expect(compareWithPlan([nuit], sessions as never, le25("05:10"), D)).toEqual([]);
});
