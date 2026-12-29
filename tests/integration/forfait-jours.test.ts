/** Forfait en jours : jours travaillés comptés pour la comptable et sur la fiche du salarié (C02-263). Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { monthlyWorkedHours } from "@/lib/services/team/employee-file";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { diffVariables } from "@/lib/team/month-close";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { addDays } from "@/lib/team/planning";
import { daysOf } from "@/lib/team/day-rate";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, cadre: string, serveur: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Forfait");
  const co = await createCompany(A.ctx, { legalName: "Forfait SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Forfait Paris" })).id;
  const hire = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Directeur",
          weeklyHours: "39",
          hourlyRateGross: "25",
        },
      })
    ).id;
  cadre = await hire("Paul");
  serveur = await hire("Lina");
  await db
    .update(schema.employeeContracts)
    .set({ timeMeasure: "jours" })
    .where(and(eq(schema.employeeContracts.employeeId, cadre), eq(schema.employeeContracts.kind, "cdi")));
  // Quatre jours dans une semaine d'octobre, dont un avec la matinée en congé.
  for (const employeeId of [cadre, serveur])
    for (const date of ["2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"])
      await createShift(A.ctx, { establishmentId: est, employeeId, date, startTime: "15:00", endTime: "23:00" });
  await setAbsence(A.ctx, { employeeId: cadre, date: "2026-10-09", kind: "conge_paye", part: "matin" });
});
afterAll(async () => {
  await pool.end();
});

it("fin de mois : 3,5 jours pour le cadre, rien pour un contrat aux heures", async () => {
  const v = await monthCloseView(A.ctx, est, "2026-10");
  const row = (id: string) => v.rows.find((r) => r.employeeId === id)!;
  expect(row(cadre).values.joursForfait).toBe("3,5");
  expect(row(serveur).values.joursForfait).toBe("");
  // Un mois envoyé avant cette colonne n'est pas « modifié » ; un nombre de jours qui change l'est.
  const { joursForfait, ...old } = row(cadre).values;
  expect(joursForfait).toBe("3,5");
  expect(diffVariables([{ ...row(cadre), values: old as never }], [row(cadre)], true)).toEqual([]);
  expect(
    diffVariables([{ ...row(cadre), values: { ...old, joursForfait: "4" } }], [row(cadre)], true).map((c) => c.field),
  ).toEqual(["joursForfait"]);
});

it("fiche : jours travaillés par mois, sans toucher aux heures", async () => {
  const [m] = await monthlyWorkedHours(A.ctx, cadre, { today: "2026-10-31" });
  expect(m).toMatchObject({ month: "2026-10", dayRate: 7 });
  expect(daysOf(m!.dayRate!)).toBe("3,5");
  expect((await monthlyWorkedHours(A.ctx, serveur, { today: "2026-10-31" }))[0]).toMatchObject({ dayRate: null });
  expect([daysOf(0), daysOf(1), daysOf(436)]).toEqual(["0", "0,5", "218"]);
});

it("RH › À faire : prévenu à 210 jours, puis au-delà de 218 ; jamais pour un contrat aux heures (C02-269)", async () => {
  const alert = async () =>
    (await rhWatch(A.ctx, est, "2026-10-31", undefined, { staffOnly: true })).items.filter((i) =>
      i.key.startsWith("forfait_jours-"),
    );
  expect(await alert()).toEqual([]);
  // 206 jours de plus : 209,5 avec la semaine d'octobre, dont une journée à moitié en congé.
  const work = (from: number, to: number) =>
    db.insert(schema.shifts).values(
      [cadre, serveur].flatMap((employeeId) =>
        Array.from({ length: to - from }, (_, i) => ({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          employeeId,
          team: "Salle",
          date: addDays("2026-01-05", from + i),
          startTime: "10:00",
          endTime: "17:00",
          createdBy: A.ctx.userId,
        })),
      ),
    );
  await work(0, 206);
  expect(await alert()).toEqual([]);
  await work(206, 207);
  expect(await alert()).toMatchObject([{ key: `forfait_jours-${cadre}`, severity: "bleu" }]);
  expect((await alert())[0]!.detail).toContain("210,5 jours travaillés");
  await work(207, 215);
  expect(await alert()).toMatchObject([{ severity: "orange", href: `/equipe/${cadre}?onglet=temps` }]);
});
