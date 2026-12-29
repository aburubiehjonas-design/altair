/** Tour 151 (C02-308) : une année tapée de travers est refusée par chaque geste RH, et rien n'est enregistré. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addCoverage, addTransport, endCoverage, endTransport } from "@/lib/services/team/employee-file";
import { addHourBankCorrection } from "@/lib/services/team/hour-bank";
import { addLeaveAdjustment } from "@/lib/services/team/leave";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { createDeduction, listAdvances, listDeductions, markAdvancePaid } from "@/lib/services/team/payroll-deductions";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { planReview } from "@/lib/services/team/team-development";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, lea: string;
const an = new Date().getFullYear();
const loin = `${an + 36}-12-15`;
const bon = `${an}-12-15`;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Années");
  const co = await createCompany(A.ctx, { legalName: "Années SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Années Paris" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: `${an}-01-05`,
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
});
afterAll(() => pool.end());

it("refuse l'année impossible partout, puis enregistre la bonne", async () => {
  const qui = { establishmentId: est, employeeId: lea };
  const gestes: Record<string, (d: string) => Promise<unknown>> = {
    prime: (date) => createPayrollBonus(A.ctx, { ...qui, date, label: "Prime fictive", amountGross: "150" }),
    acompte: (d) => createDeduction(A.ctx, { ...qui, kind: "acompte", monthFrom: d.slice(0, 7), amount: "100" }),
    mutuelle: (startDate) => addCoverage(A.ctx, lea, { kind: "adhesion", insurer: "Fictive", startDate }),
    transport: (startDate) => addTransport(A.ctx, lea, { kind: "carburant", monthlyAmount: "10", startDate }),
    congés: (effectiveDate) =>
      addLeaveAdjustment(A.ctx, { employeeId: lea, counter: "cp_n", effectiveDate, amount: "2", reason: "Reprise" }),
    banque: (date) => addHourBankCorrection(A.ctx, { ...qui, minutes: 60, date, reason: "Reprise fictive" }),
    entretien: (scheduledOn) => planReview(A.ctx, { employeeId: lea, kind: "annuel", scheduledOn }),
    shift: (date) => createShift(A.ctx, { ...qui, date, startTime: "10:00", endTime: "15:00" }),
    absence: (date) => setAbsence(A.ctx, { employeeId: lea, date, kind: "conge_paye" }),
  };
  for (const [nom, geste] of Object.entries(gestes)) await expect(geste(loin), nom).rejects.toThrow(/vérifiez l'année/);
  for (const t of [schema.payrollBonuses, schema.payrollDeductions, schema.employeeHealthCoverages, schema.shifts])
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(t))[0]!.n).toBe(0);
  // La même saisie avec la bonne année passe (la banque d'heures reste fermée tant qu'elle n'est pas activée).
  for (const [nom, geste] of Object.entries(gestes))
    if (nom !== "banque") await expect(geste(nom === "shift" ? `${an}-12-16` : bon), nom).resolves.not.toThrow();
});

it("refuse aussi une fin ou un versement en 2062", async () => {
  const [m] = await db.select().from(schema.employeeHealthCoverages);
  const [t] = await db.select().from(schema.employeeTransportAllowances);
  const [a] = await db.select().from(schema.payrollDeductions);
  await expect(endCoverage(A.ctx, m!.id, loin)).rejects.toThrow(/vérifiez l'année/);
  await expect(endTransport(A.ctx, t!.id, loin)).rejects.toThrow(/vérifiez l'année/);
  await expect(markAdvancePaid(A.ctx, a!.id, loin)).rejects.toThrow(/vérifiez l'année/);
  await markAdvancePaid(A.ctx, a!.id, bon);
  // Une saisie sur salaire peut courir des années, pas trente-six.
  const saisie = (monthTo: string) =>
    createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: lea,
      kind: "saisie",
      monthFrom: `${an}-12`,
      monthTo,
      amount: "50",
      creditor: "Fictif",
    });
  await expect(saisie(`${an + 36}-12`)).rejects.toThrow(/Le mois 12\/\d+ est dans plus de 10 ans/);
  await saisie(`${an + 4}-12`);
});

it("acompte plus élevé que le salaire du mois : signalé dans RH et dans la paie, pas la saisie sur salaire (C02-309)", async () => {
  const month = `${an}-11`;
  const qui = { establishmentId: est, employeeId: lea, monthFrom: month };
  const lus = async () => {
    const rh = (await listAdvances(A.ctx, est, { month })).rows.map((r) => [r.d.amount, r.abovePay]);
    const paie = (await listDeductions(A.ctx, est, month)).active
      .filter((r) => r.d.monthFrom === month)
      .map((r) => [r.d.kind, r.abovePay]);
    return { rh, paie };
  };
  await createDeduction(A.ctx, { ...qui, kind: "acompte", amount: "300" });
  await createDeduction(A.ctx, { ...qui, kind: "saisie", monthTo: month, amount: "5000", creditor: "Fictif" });
  expect((await lus()).rh).toEqual([["300.0000", null]]);
  // 13 €/h à 35 h : 1 971,67 € brut. Les deux acomptes du mois comptent ensemble.
  await createDeduction(A.ctx, { ...qui, kind: "acompte", amount: "1700" });
  const { rh, paie } = await lus();
  expect(rh.map((r) => r[1])).toEqual(["1971.67", "1971.67"]);
  expect(paie.sort()).toEqual([
    ["acompte", "1971.67"],
    ["acompte", "1971.67"],
    ["saisie", null],
  ]);
});
