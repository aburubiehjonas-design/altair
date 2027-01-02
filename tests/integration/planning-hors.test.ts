/** Tour 255 : restaurant qui démarre, le planning dit qui n'y est pas et pourquoi. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { equipeHorsPlanning } from "@/lib/services/team/planning-hors";
import { periodLabel } from "@/lib/services/team/planning-signatures-commun";

let T: Awaited<ReturnType<typeof makeTenant>>, U: typeof T;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Restaurant neuf");
  U = await makeTenant("Voisin");
  const co = await createCompany(T.ctx, { legalName: "Société neuve" });
  est = (await createEstablishment(T.ctx, { companyId: co.id, name: "Le Neuf" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("personne, puis une fiche sans contrat et un contrat à venir", async () => {
  expect((await getWeek(T.ctx, est, "2026-12-28")).hors).toEqual({ effectif: 0, sansContrat: [], prochain: null });
  const base = { establishmentId: est, team: "Salle", birthName: "Fictif" };
  const ivan = await createEmployee(T.ctx, { ...base, firstName: "Ivan" } as never);
  await createEmployee(T.ctx, {
    ...base,
    firstName: "Zoé",
    contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2027-01-06" },
  } as never);
  const attendu = {
    effectif: 2,
    sansContrat: [expect.objectContaining({ id: ivan.id, firstName: "Ivan" })],
    prochain: "2027-01-06",
  };
  const avant = await getWeek(T.ctx, est, "2026-12-28");
  expect(avant.rows).toEqual([]);
  expect(avant.hors).toEqual(attendu);
  expect(await equipeHorsPlanning(T.ctx, est, "2026-12-31")).toEqual(attendu);
  // Semaine de son arrivée : Zoé est au planning, seul Ivan reste à compléter.
  const arrivee = await getWeek(T.ctx, est, "2027-01-04");
  expect(arrivee.rows.map((r) => r.employee.firstName)).toEqual(["Zoé"]);
  expect(arrivee.hors).toEqual({ effectif: 1, sansContrat: attendu.sansContrat, prochain: null });
  await expect(equipeHorsPlanning(U.ctx, est, "2026-12-31")).rejects.toThrow();
});

it("période à signer : « mois d'octobre », « mois de mai »", () => {
  expect(periodLabel("mois", "2026-10-01", "2026-10-31")).toBe("mois d'octobre 2026");
  expect(periodLabel("mois", "2026-05-01", "2026-05-31")).toBe("mois de mai 2026");
});

it("fin du premier mois : la semaine oubliée est dite, et rien à comparer avec le mois d'avant", async () => {
  const lea = await createEmployee(T.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Léa",
    birthName: "Fictive",
    contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2026-11-02" },
  } as never);
  const pose = (date: string) =>
    createShift(T.ctx, {
      establishmentId: est,
      employeeId: lea.id,
      team: "Salle",
      date,
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
  await pose("2026-11-03");
  await pose("2026-11-24");
  // Semaine du 16 : un congé l'explique. Semaine du 9 : rien, personne ne l'a planifiée. Celle du 30 se paie avec novembre.
  await setAbsence(T.ctx, { employeeId: lea.id, date: "2026-11-17", kind: "conge_paye" } as never);
  const { checks } = await monthCloseView(T.ctx, est, "2026-11");
  expect(checks.find((c) => c.key === "semaines-vides")?.detail).toMatch(
    /^Léa Fictive \(semaine du 09\/11, 30\/11\) :/,
  );
  expect(checks.map((c) => c.key)).not.toContain("mois-precedent-absent");
  // Le mois suivant, le premier mois existe : la comparaison redevient utile.
  await pose("2026-12-01");
  expect((await monthCloseView(T.ctx, est, "2026-12")).checks.map((c) => c.key)).toContain("mois-precedent-absent");
});
