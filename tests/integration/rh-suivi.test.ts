import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import {
  HourBankError,
  addHourBankCorrection,
  deleteHourBankAdjustment,
  hourBankBalances,
  hourBankYear,
  hourBankYearStart,
  reportHourBank,
  setHourBank,
} from "@/lib/services/team/hour-bank";
import {
  PayrollDeductionError,
  createDeduction,
  decideAdvance,
  listAdvances,
  listDeductions,
  markAdvancePaid,
  pendingAdvanceCount,
} from "@/lib/services/team/payroll-deductions";
import { advanceAttestationPdf } from "@/lib/services/team/advance-attestation";
import { absencesOfMonth, cpMonthly, rhWatch } from "@/lib/services/team/rh-overview";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Sous-menu RH (v0.295) : bande d'heures corrigée et reportée, acomptes suivis jusqu'au versement, alertes. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: string, tom: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suivi");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Suivi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suivi Paris" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Martin",
      contract: {
        kind: "cdi",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        startDate: "2026-11-02",
        trialEndDate: "2026-12-12",
      },
    })
  ).id;
  tom = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Tom",
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        position: "Commis de cuisine",
        weeklyHours: "35",
        hourlyRateGross: "13",
        startDate: "2026-11-02",
        endDate: "2026-12-31",
        cddReason: "accroissement",
      },
    })
  ).id;
  await setHourBank(A.ctx, est, true);
  // Léa : 42 h la semaine du 30/11 (5 × 8h24 = 42 h) → +7 h.
  for (const d of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
    await createShift(A.ctx, { establishmentId: est, employeeId: lea, date: d, startTime: "09:00", endTime: "17:24" });
});
afterAll(async () => {
  await pool.end();
});

const leaOf = async (asOf = "2026-12-06") =>
  (await hourBankBalances(A.ctx, est, asOf, { includePlanned: true })).find((e) => e.id === lea)!;

describe("bande d'heures : corriger et reporter (v0.295)", () => {
  it("une correction s'ajoute au solde à sa date ; motif obligatoire ; droits et isolation", async () => {
    const before = await leaOf();
    expect(before.balance).toBe(420);
    await expect(
      addHourBankCorrection(A.ctx, {
        establishmentId: est,
        employeeId: lea,
        minutes: 120,
        date: "2026-12-02",
        reason: "",
      }),
    ).rejects.toThrow(HourBankError);
    await expect(
      addHourBankCorrection(as("chef"), {
        establishmentId: est,
        employeeId: lea,
        minutes: 120,
        date: "2026-12-02",
        reason: "bulletin",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addHourBankCorrection(B.ctx, {
        establishmentId: est,
        employeeId: lea,
        minutes: 120,
        date: "2026-12-02",
        reason: "bulletin",
      }),
    ).rejects.toThrow();
    await addHourBankCorrection(A.ctx, {
      establishmentId: est,
      employeeId: lea,
      minutes: -120,
      date: "2026-12-02",
      reason: "heures payées en novembre",
    });
    const after = await leaOf();
    expect(after.balance).toBe(300);
    expect(after.corrections).toBe(-120);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "hour_bank.correct")));
    expect(log).toBeTruthy();
  });

  it("semaine du Nouvel An comptée en entier dans l'année de son lundi, même avec des repos en fin de semaine (v0.862)", async () => {
    expect(hourBankYear("2027-01-03")).toBe(2026);
    expect(hourBankYear("2027-01-04")).toBe(2027);
    expect(hourBankYearStart(2027)).toBe("2027-01-04");
    expect(hourBankYearStart(2029)).toBe("2029-01-01");
    // 35 h du lundi 28 au jeudi 31 décembre, repos du 1er au 3 janvier : écart nul des deux côtés.
    const before = (await leaOf("2026-12-27")).balance;
    const ids: string[] = [];
    for (const d of ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"])
      ids.push(
        (
          await createShift(A.ctx, {
            establishmentId: est,
            employeeId: lea,
            date: d,
            startTime: "09:00",
            endTime: "17:45",
          })
        ).id,
      );
    const last = await leaOf("2027-01-02");
    expect(last.weeks.at(-1)).toMatchObject({ monday: "2026-12-28", base: 2100, done: 2100, diff: 0 });
    // Trois semaines sans shift entre-temps (07, 14 et 21/12) sont déjà dans le solde de la veille.
    expect(last.balance).toBe(before);
    expect((await leaOf("2027-01-10")).weeks.every((w) => w.monday >= "2027-01-04")).toBe(true);
    for (const id of ids) await db.delete(schema.shifts).where(eq(schema.shifts.id, id));
  });

  it("le report retire le solde au 31/12 et ouvre l'année suivante avec ; un nouveau report remplace l'ancien ; annulable", async () => {
    await reportHourBank(A.ctx, {
      establishmentId: est,
      employeeId: lea,
      year: 2026,
      minutes: 240,
      reason: "rush des fêtes",
    });
    await reportHourBank(A.ctx, {
      establishmentId: est,
      employeeId: lea,
      year: 2026,
      minutes: 300,
      reason: "rush des fêtes",
    });
    const y = await leaOf();
    expect(y.reportedOut).toBe(300);
    expect(y.projected - y.reportedOut!).toBe(0);
    const next = await leaOf("2027-01-05");
    expect(next.opening).toBe(300);
    expect(next.balance).toBe(300);
    const id = y.adjustments.find((a) => a.kind === "report")!.id;
    await deleteHourBankAdjustment(A.ctx, id);
    expect((await leaOf()).reportedOut).toBeNull();
  });
});

describe("acomptes : traiter et suivre jusqu'au versement (v0.295)", () => {
  it("refus avec motif ; acceptation puis versé ; attestation PDF ; isolation", async () => {
    const a = await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: tom,
      kind: "acompte",
      monthFrom: "2026-12",
      amount: "200",
      creditor: null,
      note: null,
    });
    await db
      .update(schema.payrollDeductions)
      .set({ status: "demande", decidedAt: null, decidedBy: null })
      .where(eq(schema.payrollDeductions.id, a.id));
    const b = await createDeduction(A.ctx, {
      establishmentId: est,
      employeeId: lea,
      kind: "acompte",
      monthFrom: "2026-12",
      amount: "500",
      creditor: null,
      note: null,
    });
    await db
      .update(schema.payrollDeductions)
      .set({ status: "demande", decidedAt: null, decidedBy: null })
      .where(eq(schema.payrollDeductions.id, b.id));
    expect(await pendingAdvanceCount(A.ctx, est)).toBe(2);
    expect((await listAdvances(A.ctx, est, { filter: "a_traiter" })).rows).toHaveLength(2);
    // Un acompte déjà accordé sur le mois se voit avant de répondre, sur les deux écrans (C02-184) ; un autre mois ne compte pas.
    for (const [monthFrom, amount] of [
      ["2026-12", "150.50"],
      ["2026-11", "80"],
    ] as const)
      await createDeduction(A.ctx, {
        establishmentId: est,
        employeeId: tom,
        kind: "acompte",
        monthFrom,
        amount,
        creditor: null,
        note: null,
      });
    const waiting = (await listAdvances(A.ctx, est, { filter: "a_traiter" })).rows;
    expect(waiting.map((r) => [r.d.employeeId, r.granted]).sort()).toEqual(
      [
        [tom, "150.50"],
        [lea, null],
      ].sort(),
    );
    const card = (await listDeductions(A.ctx, est, "2026-12")).pending.find((r) => r.d.employeeId === tom);
    expect(card?.granted).toBe("150.50");
    await decideAdvance(A.ctx, b.id, false, undefined, "plafond");
    await decideAdvance(A.ctx, a.id, true);
    await expect(advanceAttestationPdf(A.ctx, a.id)).rejects.toThrow(PayrollDeductionError);
    await expect(markAdvancePaid(B.ctx, a.id, "2026-12-15")).rejects.toThrow(PayrollDeductionError);
    await expect(markAdvancePaid(A.ctx, b.id, "2026-12-15")).rejects.toThrow(/accepté/);
    await markAdvancePaid(A.ctx, a.id, "2026-12-15");
    const verses = (await listAdvances(A.ctx, est, { filter: "verses" })).rows;
    expect(verses.map((r) => r.d.paidOn)).toEqual(["2026-12-15"]);
    expect((await listAdvances(A.ctx, est, { filter: "refuses" })).rows[0]!.d.decisionNote).toBe("plafond");
    const pdf = await advanceAttestationPdf(A.ctx, a.id);
    expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe("%PDF");
    await expect(listAdvances(as("chef"), est)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("à surveiller, congés et absences (v0.295)", () => {
  it("fin d'essai et fin de CDD signalées ; chiffres clés ; DPAE manquante", async () => {
    const w = await rhWatch(A.ctx, est, "2026-12-08");
    const keys = w.items.map((i) => i.key);
    expect(keys).toContain(`essai-${lea}`);
    expect(keys).toContain(`cdd-${tom}`);
    expect(w.kpis.inContract).toBe(2);
    expect(w.kpis.plannedWeekMinutes).toBe(0);
    expect(w.kpis.absenteeism).toBe("0,0 %");
  });

  it("congés payés du mois en cours : une ligne par salarié ; absences du mois par type", async () => {
    const cp = await cpMonthly(A.ctx, est, "2026-12", "2026-12-08");
    expect(cp.lines.map((l) => l.name).sort()).toEqual(["Léa Martin", "Tom Fictif"]);
    expect(cp.lines[0]!.row.when).toBe("current");
    await db.insert(schema.planningAbsences).values({
      organizationId: A.org.id,
      employeeId: tom,
      date: "2026-12-03",
      kind: "maladie",
      part: "journee",
      createdBy: A.ctx.userId,
    });
    const abs = await absencesOfMonth(A.ctx, est, "2026-12");
    expect(abs.lines).toEqual([expect.objectContaining({ id: tom, total: 2, byKind: { maladie: 2 } })]);
  });
});
