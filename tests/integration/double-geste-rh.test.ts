import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createDeduction } from "@/lib/services/team/payroll-deductions";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { addHourBankCorrection, reportHourBank } from "@/lib/services/team/hour-bank";
import { addLeaveAdjustment } from "@/lib/services/team/leave";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { addCoverage } from "@/lib/services/team/employee-file";
import { requestAbsence } from "@/lib/services/team/employee-demandes";
import { createShift } from "@/lib/services/team/planning";
import { duplicateWeek, setWeekPublished } from "@/lib/services/team/planning-publication";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Double appui, ou nouvel essai après une coupure alors que le premier envoi était passé : une seule ligne. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;
const MON = "2027-02-01",
  NEXT = "2027-02-08";

/** Deux envois en même temps, puis un troisième juste après : aucun ne doit échouer. */
async function troisFois(run: () => Promise<unknown>) {
  await Promise.all([run(), run()]);
  await run();
}
const nombre = async (table: Parameters<typeof db.$count>[0], filtre?: Parameters<typeof db.$count>[1]) =>
  db.$count(table, filtre);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Double geste");
  const co = await createCompany(A.ctx, { legalName: "Double geste SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Double geste Paris" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, emp));
});
afterAll(async () => {
  await pool.end();
});

describe("un geste répété n'enregistre qu'une ligne", () => {
  it("acompte, prime, bande d'heures, compteur de congés, mutuelle, pointage saisi", async () => {
    await troisFois(() =>
      createDeduction(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        kind: "acompte",
        monthFrom: "2026-12",
        amount: "150",
      }),
    );
    expect(await nombre(schema.payrollDeductions)).toBe(1);

    const prime = {
      establishmentId: est,
      employeeId: emp,
      date: "2026-12-20",
      label: "Prime de Noël",
      amountGross: "100",
    };
    await troisFois(() => createPayrollBonus(A.ctx, prime));
    expect(await nombre(schema.payrollBonuses)).toBe(1);

    await troisFois(() =>
      addHourBankCorrection(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        minutes: 90,
        date: "2026-12-10",
        reason: "Reprise",
      }),
    );
    expect(await nombre(schema.hourBankAdjustments)).toBe(1);
    await troisFois(() =>
      reportHourBank(A.ctx, { establishmentId: est, employeeId: emp, year: 2026, minutes: 90, reason: "Report" }),
    );
    expect(await nombre(schema.hourBankAdjustments, eq(schema.hourBankAdjustments.kind, "report"))).toBe(1);

    await troisFois(() =>
      addLeaveAdjustment(A.ctx, {
        employeeId: emp,
        counter: "cp_n",
        effectiveDate: "2026-12-01",
        amount: "2,5",
        reason: "Reprise",
      }),
    );
    expect(await nombre(schema.leaveAdjustments)).toBe(1);

    await troisFois(() =>
      addCoverage(A.ctx, emp, {
        kind: "adhesion",
        insurer: "Mutuelle Exemple",
        employerShare: "20",
        employeeShare: "20",
        startDate: "2026-12-01",
      }),
    );
    expect(await nombre(schema.employeeHealthCoverages)).toBe(1);

    await troisFois(() =>
      addManualEvent(
        A.ctx,
        { employeeId: emp, kind: "in", day: "2026-12-10", time: "10:00", reason: "Oubli" },
        new Date("2026-12-11T10:00:00Z"),
      ),
    );
    expect(await nombre(schema.clockEvents)).toBe(1);
  });

  it("une saisie différente, ou la même plus tard, est bien enregistrée", async () => {
    const prime = {
      establishmentId: est,
      employeeId: emp,
      date: "2026-12-20",
      label: "Prime de Noël",
      amountGross: "100",
    };
    await createPayrollBonus(A.ctx, { ...prime, amountGross: "120" });
    expect(await nombre(schema.payrollBonuses)).toBe(2);
    await db.update(schema.payrollBonuses).set({ createdAt: sql`now() - interval '2 minutes'` });
    await createPayrollBonus(A.ctx, prime);
    expect(await nombre(schema.payrollBonuses)).toBe(3);
  });

  it("fiche salarié : une seule personne au registre ; contrat : un seul", async () => {
    const fiche = () =>
      createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Tom",
        birthName: "Exemple",
        // La base range ces deux-là sous une autre forme (C12-397) : la comparaison ne retrouvait plus la fiche.
        phone: "06 12 34 56 78",
        email: "Tom.Exemple@Exemple.test",
      });
    const [a, b] = await Promise.all([fiche(), fiche()]);
    expect(a.id).toBe(b.id);
    const contrat = () =>
      addContract(A.ctx, a.id, {
        kind: "cdi",
        startDate: "2026-12-01",
        position: "Cuisinier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      });
    const r = await Promise.allSettled([contrat(), contrat()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await nombre(schema.employeeContracts, eq(schema.employeeContracts.employeeId, a.id))).toBe(1);
  });

  it("planning : shift, absence et demande d'absence en un seul exemplaire", async () => {
    await troisFois(() =>
      createShift(A.ctx, { establishmentId: est, employeeId: emp, date: MON, startTime: "10:00", endTime: "15:00" }),
    );
    expect(await nombre(schema.shifts, eq(schema.shifts.employeeId, emp))).toBe(1);
    // Deux postes à pourvoir identiques sont voulus : jamais écartés.
    const ouvert = { establishmentId: est, team: "Salle", date: MON, startTime: "18:00", endTime: "23:00" };
    await createShift(A.ctx, ouvert);
    await createShift(A.ctx, ouvert);
    expect(await nombre(schema.shifts, isNull(schema.shifts.employeeId))).toBe(2);
    await troisFois(() => setAbsence(A.ctx, { employeeId: emp, date: "2027-02-03", kind: "repos_hebdo" }));
    expect(await nombre(schema.planningAbsences)).toBe(1);
    const r = await Promise.allSettled(
      [1, 2].map(() => requestAbsence(A.ctx, { kind: "conge_paye", part: "journee", startDate: "2027-03-01" })),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await nombre(schema.absenceRequests)).toBe(1);
  });

  it("copie de la semaine refaite : aucun shift en double, même à pourvoir", async () => {
    const r = await Promise.all([1, 2].map(() => duplicateWeek(A.ctx, est, MON, NEXT)));
    expect(r.map((x) => x.copied).sort()).toEqual([0, 3]);
    expect(await duplicateWeek(A.ctx, est, MON, NEXT)).toMatchObject({ copied: 0, skipped: 3 });
    expect(await nombre(schema.shifts, eq(schema.shifts.date, NEXT))).toBe(3);
    // Un poste pourvu entre-temps reste à compléter une seule fois : seul le manquant revient.
    const [o] = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.date, NEXT), isNull(schema.shifts.employeeId)));
    await db.delete(schema.shifts).where(eq(schema.shifts.id, o!.id));
    expect((await duplicateWeek(A.ctx, est, MON, NEXT)).copied).toBe(1);
  });

  it("publication appuyée deux fois : l'équipe n'est prévenue qu'une fois", async () => {
    await Promise.all([1, 2].map(() => setWeekPublished(A.ctx, est, MON, true)));
    const avis = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.ctx.userId));
    expect(avis.filter((n) => /planning/i.test(n.kind)).length).toBeLessThanOrEqual(1);
  });
});
