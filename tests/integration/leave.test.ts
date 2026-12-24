import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, gte } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setAbsence, validateShift } from "@/lib/services/team/planning";
import {
  decideAbsenceRequest,
  holidaysInRequest,
  grantEmployeeAccess,
  requestAbsence,
  acceptInvite,
} from "@/lib/services/team/employee-space";
import {
  addLeaveAdjustment,
  adoptPayslipBalance,
  deleteLeaveAdjustment,
  getLeaveSettings,
  leaveBalancesFor,
  leaveCounters,
  leaveDetail,
  myLeaveBalance,
  saveLeaveSettings,
} from "@/lib/services/team/leave";
import { cpDaysBetween } from "@/lib/team/leave";
import { loadAccessContext } from "@/lib/services/core/access";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, eva: string, max: string, extra: string, gone: string;
const TODAY = "2026-11-30";
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conges");
  B = await makeTenant("CongesAutre");
  const co = await createCompany(A.ctx, { legalName: "Congés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Congés" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Congés" })).id;
  const mk = (firstName: string, kind: "cdi" | "extra", startDate: string, e = est, email: string | null = null) =>
    createEmployee(A.ctx, {
      establishmentId: e,
      team: "Cuisine",
      firstName,
      birthName: "Exemple",
      email,
      contract: {
        kind,
        startDate,
        position: "Commis",
        weeklyHours: kind === "extra" ? undefined : "39",
        hourlyRateGross: "12",
        ...(kind === "extra" ? { endDate: "2026-12-31", cddReason: "usage" } : {}),
      },
    }).then((r) => r.id);
  eva = await mk("Eva", "cdi", "2025-06-01", est, "eva@test.local");
  max = await mk("Max", "cdi", "2026-10-01");
  extra = await mk("Léo", "extra", "2026-11-01");
  gone = await mk("Zoé", "cdi", "2026-01-01", est2);
  await db
    .update(schema.employeeContracts)
    .set({ endDate: "2026-09-30" })
    .where(eq(schema.employeeContracts.employeeId, gone));
  // Eva : une semaine de CP en juillet (6 jours ouvrables). Max : 3 jours pris alors qu'il n'a acquis que 2,5.
  await setAbsence(A.ctx, { employeeId: eva, date: "2026-07-06", until: "2026-07-12", kind: "conge_paye" });
  await setAbsence(A.ctx, { employeeId: max, date: "2026-11-02", until: "2026-11-04", kind: "conge_paye" });
});
afterAll(async () => {
  await pool.end();
});

describe("compteurs de congés payés", () => {
  it("droits et cloisonnement", async () => {
    await expect(leaveCounters({ ...A.ctx, role: "staff" }, { establishmentIds: [est] })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(await leaveCounters(B.ctx, { establishmentIds: [est], filter: "tous" })).toEqual([]);
    await expect(leaveDetail(B.ctx, eva)).rejects.toThrow();
    await expect(
      saveLeaveSettings({ ...A.ctx, role: "chef" }, { establishmentId: est, cpUnit: "ouvres", overtimeAsRest: false }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addLeaveAdjustment(B.ctx, {
        employeeId: eva,
        counter: "cp_n1",
        effectiveDate: TODAY,
        amount: "3",
        reason: "Essai",
      }),
    ).rejects.toThrow();
  });

  it("tableau : N-1 puis N, solde négatif, extras non concernés, filtres", async () => {
    const rows = await leaveCounters(A.ctx, { establishmentIds: [est, est2], today: TODAY });
    expect(rows.map((r) => r.employee.name)).toEqual(["Eva Exemple", "Léo Exemple", "Max Exemple"]);
    const e = rows.find((r) => r.employee.id === eva)!;
    expect(e.cp).toMatchObject({
      acquiredPrev: "30.00",
      takenPrev: "6.00",
      balancePrev: "24.00",
      acquiredCur: "12.50",
      takenCur: "0.00",
      total: "36.50",
    });
    const m = rows.find((r) => r.employee.id === max)!;
    expect(m.cp).toMatchObject({ acquiredCur: "2.50", takenCur: "3.00", balanceCur: "-0.50", total: "-0.50" });
    expect(rows.find((r) => r.employee.id === extra)!.cp.eligible).toBe(false);
    const left = await leaveCounters(A.ctx, { establishmentIds: [est, est2], filter: "sortis", today: TODAY });
    expect(left.map((r) => r.employee.id)).toEqual([gone]);
    // 9 mois (janvier-septembre) à 2,5 = 22,5 j, période close au 31/05 seulement pour la suivante : ici N-1 = 12,5 arrondi à 13.
    expect(left[0]!.cp).toMatchObject({ acquiredPrev: "13.00", acquiredCur: "10.00" });
    expect(
      (await leaveCounters(A.ctx, { establishmentIds: [est], search: "max", today: TODAY })).map((r) => r.employee.id),
    ).toEqual([max]);
  });

  it("réglage en jours ouvrés et reprise de solde journalisée", async () => {
    await saveLeaveSettings(A.ctx, { establishmentId: est, cpUnit: "ouvres", overtimeAsRest: false });
    expect(await getLeaveSettings(A.ctx, est)).toEqual({ cpUnit: "ouvres", overtimeAsRest: false });
    await expect(
      addLeaveAdjustment(A.ctx, {
        employeeId: max,
        counter: "cp_n1",
        effectiveDate: TODAY,
        amount: "abc",
        reason: "Reprise",
      }),
    ).rejects.toThrow(/Nombre invalide/);
    await addLeaveAdjustment(A.ctx, {
      employeeId: max,
      counter: "cp_n1",
      effectiveDate: "2026-10-01",
      amount: "4,5",
      reason: "Reprise du solde de l'ancien logiciel",
    });
    const d = await leaveDetail(A.ctx, max, { today: TODAY });
    // Ouvrés : 25/12 en octobre, 3 jours pris (lundi-mercredi) imputés sur la reprise N-1.
    expect(d.row.cp).toMatchObject({
      unit: "ouvres",
      acquiredPrev: "4.50",
      takenPrev: "3.00",
      balancePrev: "1.50",
      acquiredCur: "2.08",
      total: "3.58",
    });
    expect(d.adjustments).toHaveLength(1);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["leave.settings", "leave.adjustment.create"]));
    await deleteLeaveAdjustment(A.ctx, d.adjustments[0]!.id);
    expect((await leaveDetail(A.ctx, max, { today: TODAY })).row.cp.total).toBe("-0.92");
  });

  it("repos compensateur : heures sup réelles converties, jour de récupération décompté", async () => {
    await saveLeaveSettings(A.ctx, { establishmentId: est, cpUnit: "ouvrables", overtimeAsRest: true });
    // Semaine du 9 novembre : 5 × 8 h validées = 40 h sur un contrat 39 h → seule la 40e heure, à +20 % = 1 h 12 de
    // repos (RH-01, v0.542 : les heures du contrat sont déjà payées).
    for (let i = 0; i < 5; i++) {
      const s = await createShift(A.ctx, {
        establishmentId: est,
        employeeId: eva,
        date: `2026-11-${String(9 + i).padStart(2, "0")}`,
        startTime: "10:00",
        endTime: "18:30",
        breakMinutes: 30,
      });
      await validateShift(A.ctx, s.id, {});
    }
    await setAbsence(A.ctx, { employeeId: eva, date: "2026-11-20", kind: "recuperation", part: "matin" });
    const [row] = await leaveCounters(A.ctx, { establishmentIds: [est], search: "eva", today: TODAY });
    // 72 min acquises − 39 h / 5 / 2 = 234 min.
    expect(row!.rc).toMatchObject({ enabled: true, acquiredMin: 72, takenMin: 234, balanceMin: 72 - 234 });
  });

  it("repos compensateur : les heures d'il y a deux ans comptent encore (C02-040)", async () => {
    const [row] = await leaveCounters(A.ctx, { establishmentIds: [est], search: "eva", today: "2028-06-15" });
    expect(row!.rc).toMatchObject({ acquiredMin: 72, takenMin: 234 });
  });

  it("solde du bulletin : repris une seule fois, droits et mois vérifiés (C02-041)", async () => {
    const saisie = { employeeId: eva, month: "2026-10", balancePrev: "7,5", balanceCur: "11" };
    const opts = { today: TODAY };
    await expect(adoptPayslipBalance({ ...A.ctx, role: "staff" }, saisie, opts)).rejects.toThrow(PermissionDeniedError);
    await expect(adoptPayslipBalance(B.ctx, saisie, opts)).rejects.toThrow(/introuvable/);
    await expect(adoptPayslipBalance(A.ctx, { ...saisie, month: "2026-11" }, opts)).rejects.toThrow(/mois terminé/);
    await expect(adoptPayslipBalance(A.ctx, { ...saisie, month: "2024-01" }, opts)).rejects.toThrow(/Aucun contrat/);
    await expect(adoptPayslipBalance(A.ctx, { ...saisie, balancePrev: "-3" }, opts)).rejects.toThrow(/Solde N-1/);
    const deux = await Promise.all([
      adoptPayslipBalance(A.ctx, saisie, opts),
      adoptPayslipBalance(A.ctx, saisie, opts),
    ]);
    expect(deux.filter((r) => r.changed)).toHaveLength(1);
    const d = await leaveDetail(A.ctx, eva, opts);
    expect(d.row.cp).toMatchObject({ balancePrev: "7.50", balanceCur: "11.00" });
    for (const a of d.adjustments) await deleteLeaveAdjustment(A.ctx, a.id);
  });

  it("demande acceptée : le compteur bouge seul ; le salarié voit son solde", async () => {
    const r = await grantEmployeeAccess(A.ctx, eva);
    const s = await acceptInvite(r.token!, "MotDePasseEva-2026", { ip: "203.0.113.9", userAgent: "vitest" });
    const evaCtx = (await loadAccessContext(s.userId, A.org.id))!;
    const before = (await myLeaveBalance(evaCtx))!;
    const day = future(20);
    await requestAbsence(evaCtx, { kind: "conge_paye", startDate: day, endDate: day, part: "journee" });
    const [req] = await db.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.employeeId, eva));
    await decideAbsenceRequest(A.ctx, req!.id, true);
    const after = (await myLeaveBalance(evaCtx))!;
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    expect(Number(after.cp.upcoming) - Number(before.cp.upcoming)).toBe(dow === 0 ? 0 : 1);
    expect((await leaveBalancesFor(A.ctx, [eva, max])).size).toBe(2);
    expect(await myLeaveBalance(A.ctx)).toBeNull();
  });

  it("férié dans la demande : annoncé, et posé « férié chômé » si le restaurant est fermé (v0.889)", async () => {
    // Du lundi 20 décembre 2027 au dimanche 2 janvier 2028 : samedi 25 décembre et samedi 1er janvier.
    const r = { kind: "conge_paye" as const, part: "journee" as const, startDate: "2027-12-20", endDate: "2028-01-02" };
    expect(cpDaysBetween(r, "ouvrables")).toBe("12.00");
    expect(holidaysInRequest(r, "ouvrables", "75004").map((h) => h.date)).toEqual(["2027-12-25", "2028-01-01"]);
    // En jours ouvrés, un samedi n'est jamais décompté ; en Alsace, le 26 décembre tombe un dimanche.
    expect(holidaysInRequest(r, "ouvres", "75004")).toEqual([]);
    expect(holidaysInRequest(r, "ouvrables", "67000")).toHaveLength(2);
    expect(holidaysInRequest({ ...r, kind: "sans_solde" }, "ouvrables", "75004")).toEqual([]);
    const ask = async (employeeId: string, holidaysOff: boolean) => {
      const [q] = await db
        .insert(schema.absenceRequests)
        .values({ ...r, organizationId: A.org.id, employeeId, createdBy: A.ctx.userId })
        .returning({ id: schema.absenceRequests.id });
      await decideAbsenceRequest(A.ctx, q!.id, true, null, undefined, { holidaysOff });
      const rows = await db
        .select({ d: schema.planningAbsences.date, k: schema.planningAbsences.kind })
        .from(schema.planningAbsences)
        .where(and(eq(schema.planningAbsences.employeeId, employeeId), gte(schema.planningAbsences.date, r.startDate)));
      expect(rows).toHaveLength(14);
      return rows
        .filter((x) => x.k === "ferie")
        .map((x) => x.d)
        .sort();
    };
    expect(await ask(eva, true)).toEqual(["2027-12-25", "2028-01-01"]);
    expect(await ask(max, false)).toEqual([]);
  });
});
