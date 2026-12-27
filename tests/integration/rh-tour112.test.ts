/** Audit 360° RH, tour 112 : sorties du mois et bande d'heures d'un stagiaire, d'un dirigeant et d'un extra. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { addHourBankCorrection, hourBankBalances, setHourBank } from "@/lib/services/team/hour-bank";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 112");
  const co = await createCompany(A.ctx, { legalName: "Tour 112 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tour 112 Paris" })).id;
  const people = [
    [
      "Salome",
      { kind: "cdd", endDate: "2026-11-20", weeklyHours: "35", hourlyRateGross: "13", cddReason: "accroissement" },
    ],
    ["Iris", { kind: "stage", endDate: "2026-11-20", weeklyHours: "35" }],
    ["Denis", { kind: "dirigeant" }],
    ["Enzo", { kind: "extra", endDate: "2026-12-31", hourlyRateGross: "13", cddReason: "usage" }],
  ] as const;
  for (const [firstName, contract] of people)
    ids[firstName] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: { startDate: "2026-11-02", position: "Serveur", ...contract },
      })
    ).id;
  // Neuf heures de présence le même jour pour le stagiaire et le dirigeant : aucun compteur à ouvrir pour autant.
  for (const n of ["Iris", "Denis"])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ids[n]!,
      date: "2026-11-03",
      startTime: "09:00",
      endTime: "18:00",
    });
});
afterAll(async () => {
  await pool.end();
});

it("fin de mois : les papiers de départ sont demandés pour le salarié, pas pour le stagiaire (C02-261)", async () => {
  const v = await monthCloseView(A.ctx, est, "2026-11");
  const exits = v.checks.find((c) => c.title === "Sorties du mois")!;
  expect(exits.detail).toContain("Salome Fictif");
  expect(exits.detail).not.toContain("Iris");
});

it("bande d'heures : ni stagiaire, ni dirigeant, ni extra sans durée ; un solde corrigé reste visible (C02-262)", async () => {
  await setHourBank(A.ctx, est, true);
  const names = async () => (await hourBankBalances(A.ctx, est, "2026-11-22")).map((e) => e.name.split(" ")[0]);
  expect(await names()).toEqual(["Salome"]);
  await addHourBankCorrection(A.ctx, {
    establishmentId: est,
    employeeId: ids.Denis!,
    date: "2026-11-10",
    minutes: 120,
    reason: "Reprise d'un ancien compteur",
  });
  expect(await names()).toEqual(["Denis", "Salome"]);
});
