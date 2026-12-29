import { describe, expect, it } from "vitest";
import { heuresRetenues } from "@/lib/services/team/payroll-cost-heures";

/** Journée validée en partie (C12-177, C12-178) : les heures déjà validées comptent toujours. Données fictives. */
type Lignes = Parameters<typeof heuresRetenues>[0];
const JOUR = "2026-11-10"; // mardi, semaine du 9
const service = (establishmentId: string, startTime: string, endTime: string, valide: boolean) =>
  ({
    establishmentId,
    employeeId: "eva",
    team: "Salle",
    date: JOUR,
    startTime,
    endTime,
    breakMinutes: 0,
    actualStart: null,
    actualEnd: null,
    actualBreakMinutes: null,
    noShow: false,
    validatedAt: valide ? new Date("2026-11-10T16:00:00Z") : null,
    meals: 0,
  }) as Lignes["shifts"][number];
const lire = async (l: Partial<Lignes>) =>
  (await heuresRetenues({ shifts: [], weeks: [], events: [], otherShifts: [], otherEvents: [], ...l })).chosen.map(
    ({ g, h, supersededMinutes }) => [g.est, h.method, h.minutes, h.draftMinutes, supersededMinutes],
  );
const publiee = (establishmentId: string, teams: string[] | null = null) => ({
  establishmentId,
  weekStart: "2026-11-09",
  teams,
});
const midi = (est: string, valide = true) => service(est, "11:00", "15:00", valide);
const soir = (est: string, valide = false) => service(est, "18:00", "23:00", valide);

describe("journée validée en partie", () => {
  it("semaine non publiée : le midi validé compte, le soir reste en attente", async () => {
    expect(await lire({ shifts: [midi("A"), soir("A")] })).toEqual([["A", "validated", 240, 300, 0]]);
    expect(await lire({ shifts: [midi("A", false), soir("A")] })).toEqual([["A", null, 0, 540, 0]]);
  });

  it("semaine publiée : le midi validé et le soir prévu comptent, comme avant", async () => {
    expect(await lire({ shifts: [midi("A"), soir("A")], weeks: [publiee("A")] })).toEqual([
      ["A", "planning", 540, 0, 0],
    ]);
  });

  it("heures réelles dans un autre restaurant : seul le prévu s'efface, pas le midi validé", async () => {
    const shifts = [midi("A"), soir("A"), soir("B", true)];
    const attendu = ["A", "validated", 240, 0, 300];
    expect(await lire({ shifts, weeks: [publiee("A"), publiee("B")] })).toEqual([
      attendu,
      ["B", "validated", 300, 0, 0],
    ]);
    // Restaurant consulté seul : même chiffre que dans le groupe.
    expect(await lire({ shifts: shifts.slice(0, 2), otherShifts: shifts.slice(2), weeks: [publiee("A")] })).toEqual([
      attendu,
    ]);
  });

  it("un midi validé efface aussi un service seulement prévu ailleurs, vu du groupe ou de l'autre restaurant", async () => {
    const [m, s, b] = [midi("A"), soir("A"), soir("B")];
    expect(await lire({ shifts: [m, s, b], weeks: [publiee("A"), publiee("B")] })).toEqual([
      ["A", "planning", 540, 0, 0],
      ["B", "validated", 0, 0, 300],
    ]);
    expect(await lire({ shifts: [b], otherShifts: [m, s], weeks: [publiee("B")] })).toEqual([
      ["B", "validated", 0, 0, 300],
    ]);
  });
});
