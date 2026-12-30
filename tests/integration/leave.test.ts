import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { postedAbsencesText } from "@/lib/team/planning";
import { createShift } from "@/lib/services/team/planning";
import { moveAbsences, removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { absenceSuites, removeAbsenceUntil } from "@/lib/services/team/planning-absence-suite";
import { validateShift } from "@/lib/services/team/planning-validation";
import {
  decideAbsenceRequest,
  holidaysInRequest,
  listAbsenceRequests,
  requestAbsence,
} from "@/lib/services/team/employee-demandes";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import {
  addLeaveAdjustment,
  adoptPayslipBalance,
  balancesOnExit,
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
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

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

  it("C12-142 : qui ne lit pas les motifs d'absence ne devine pas un arrêt maladie dans le détail", async () => {
    const jours = ["2026-10-20", "2026-10-21"];
    for (const date of jours) await setAbsence(A.ctx, { employeeId: eva, date, kind: "maladie", part: "journee" });
    const mois = (d: Awaited<ReturnType<typeof leaveDetail>>) =>
      d.row.cp.periods.flatMap((p) => p.months).find((m) => m.month === "2026-10")!;
    const rh = await leaveDetail(A.ctx, eva, { today: TODAY });
    expect(mois(rh).reducedDays).toBe("0.40"); // 2 jours d'arrêt × 0,20
    const chef = await leaveDetail({ ...A.ctx, role: "chef" }, eva, { today: TODAY });
    expect(mois(chef)).toMatchObject({ reducedDays: null, eligibleDays: null, acquired: mois(rh).acquired });
    // C02-245 : la fiche montre aussi les absences qui ne bougent aucun compteur ; sans le motif, rien ne les distingue.
    await setAbsence(A.ctx, { employeeId: eva, date: "2026-10-22", kind: "accident_travail", part: "journee" });
    const vus = (d: Awaited<ReturnType<typeof leaveDetail>>) =>
      d.leaves.filter((l) => l.date >= "2026-10-20" && l.date <= "2026-10-22").map((l) => [l.kind, l.counted]);
    expect(vus(await leaveDetail(A.ctx, eva, { today: TODAY }))).toEqual([
      ["maladie", true],
      ["maladie", true],
      ["accident_travail", false],
    ]);
    expect(vus(await leaveDetail({ ...A.ctx, role: "chef" }, eva, { today: TODAY }))).toEqual([
      ["absent", true],
      ["absent", true],
      ["absent", true],
    ]);
    const accident = (await leaveDetail(A.ctx, eva, { today: TODAY })).leaves.find((l) => l.date === "2026-10-22")!;
    await removeAbsence(A.ctx, accident.id);
    // C02-248 : une grève retire des jours acquis, le détail des compteurs doit la montrer.
    await setAbsence(A.ctx, { employeeId: eva, date: "2026-10-22", kind: "greve", part: "journee" });
    expect(vus(await leaveDetail(A.ctx, eva, { today: TODAY })).at(-1)).toEqual(["greve", true]);
    const greve = (await leaveDetail(A.ctx, eva, { today: TODAY })).leaves.find((l) => l.date === "2026-10-22")!;
    await removeAbsence(A.ctx, greve.id);
    expect(chef.leaves.filter((l) => jours.includes(l.date)).map((l) => l.kind)).toEqual(["absent", "absent"]);
    const [ligne] = await leaveCounters(
      { ...A.ctx, role: "chef" },
      { establishmentIds: [est], search: "eva", today: TODAY },
    );
    expect(ligne!.sickReturn).toBeNull();
    expect(ligne!.cp.total).toBe(rh.row.cp.total);
    for (const l of rh.leaves.filter((x) => jours.includes(x.date))) await removeAbsence(A.ctx, l.id);
  });

  it("repos compensateur : heures sup réelles converties, jour de récupération décompté", async () => {
    // Réglage actif depuis novembre : il vaut à partir du mois où il est coché (C02-098).
    await saveLeaveSettings(A.ctx, { establishmentId: est, cpUnit: "ouvrables", overtimeAsRest: true }, db, {
      today: "2026-11-02",
    });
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

  it("malade l'après-midi d'un congé : le matin reste en congé (C02-277)", async () => {
    const P = schema.planningAbsences;
    const { id: noe } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noe",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    const pose = (date: string, kind: string, part = "journee", until?: string) =>
      setAbsence(A.ctx, { employeeId: noe, date, until, kind, part });
    const jours = async () =>
      (
        await db
          .select({ id: P.id, d: P.date, k: P.kind, p: P.part })
          .from(P)
          .where(eq(P.employeeId, noe))
          .orderBy(P.date, P.part)
      ).map((x) => ({ id: x.id, t: `${x.d.slice(8)} ${x.k} ${x.p}` }));
    const lus = async () => (await jours()).map((x) => x.t).sort();
    await pose("2027-06-14", "conge_paye", "journee", "2027-06-15");
    const r = await pose("2027-06-14", "maladie", "apres_midi");
    // Le message dit la moitié remplacée, pas toute la journée.
    expect(postedAbsencesText(r.replaced)).toBe("Congé payé le 14/06 (après-midi)");
    expect(await lus()).toEqual(["14 conge_paye matin", "14 maladie apres_midi", "15 conge_paye journee"]);
    // Même motif : c'est un congé raccourci, l'autre moitié est rendue.
    await pose("2027-06-15", "conge_paye", "matin");
    expect(await lus()).toContain("15 conge_paye matin");
    expect(await lus()).toHaveLength(3);
    // Glissée sur une journée entière d'un autre motif : même règle.
    await pose("2027-06-16", "formation");
    const malade = (await jours()).find((x) => x.t === "14 maladie apres_midi")!;
    const m = await moveAbsences(A.ctx, [malade.id], { dayOffset: 2 });
    expect(m.replaced).toEqual([{ date: "2027-06-16", kind: "formation", part: "apres_midi" }]);
    expect(await lus()).toEqual([
      "14 conge_paye matin",
      "15 conge_paye matin",
      "16 formation matin",
      "16 maladie apres_midi",
    ]);
  });

  it("long arrêt : posé en une fois, retiré d'un coup au retour anticipé (C02-279)", async () => {
    const P = schema.planningAbsences;
    const { id: ines } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ines",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    const pose = (date: string, kind: string, until?: string, part = "journee") =>
      setAbsence(A.ctx, { employeeId: ines, date, until, kind, part });
    const jours = async () =>
      (await db.select({ id: P.id, d: P.date, k: P.kind }).from(P).where(eq(P.employeeId, ines)).orderBy(P.date)).map(
        (x) => ({ ...x, t: `${x.d} ${x.k}` }),
      );
    // Congé maternité : 16 semaines, 112 jours.
    expect((await pose("2028-09-06", "conge_maternite", "2028-12-26")).posted).toBe(112);
    await expect(pose("2028-09-06", "conge_maternite", "2029-12-26")).rejects.toThrow("Un an au maximum");
    await expect(pose("2028-06-01", "conge_paye", "2028-08-30")).rejects.toThrow("62 jours au maximum");
    // Un jour d'un autre motif coupe la suite ; un arrêt repris plus loin n'en fait pas partie.
    await pose("2028-12-20", "conge_paye");
    const lus = await absenceSuites(A.ctx, ines, "2028-12-01");
    const first = (await jours()).find((x) => x.d === "2028-12-01")!;
    expect([...lus]).toEqual([[first.id, { until: "2028-12-19", days: 19 }]]);
    expect((await absenceSuites(A.ctx, ines, "2028-12-20")).size).toBe(0);
    await expect(absenceSuites({ ...A.ctx, role: "staff" }, ines, "2028-12-01")).rejects.toThrow(PermissionDeniedError);
    expect((await absenceSuites(B.ctx, ines, "2028-12-01")).size).toBe(0);
    await expect(removeAbsenceUntil(B.ctx, first.id, "2028-12-19")).rejects.toThrow("introuvable");
    expect(await removeAbsenceUntil(A.ctx, first.id, "2028-12-20")).toEqual({ removed: 19 });
    const reste = (await jours()).filter((x) => x.d >= "2028-11-30").map((x) => x.t);
    expect(reste[0]).toBe("2028-11-30 conge_maternite");
    expect(reste[1]).toBe("2028-12-20 conge_paye");
    expect(reste[2]).toBe("2028-12-21 conge_maternite");
    expect(reste).toHaveLength(8);
    // Déjà retirée depuis un autre écran.
    await expect(removeAbsenceUntil(A.ctx, first.id, "2028-12-19")).rejects.toThrow("introuvable");
  });

  it("un congé accepté garde l'arrêt maladie et le férié déjà posés (C02-074)", async () => {
    const A1 = schema.planningAbsences;
    const { id: kim } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Kim",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    const ask = async (startDate: string, endDate: string, part: "journee" | "matin" = "journee") => {
      const [q] = await db
        .insert(schema.absenceRequests)
        .values({
          kind: "conge_paye",
          part,
          startDate,
          endDate,
          organizationId: A.org.id,
          employeeId: kim,
          createdBy: A.ctx.userId,
        })
        .returning({ id: schema.absenceRequests.id });
      return q!.id;
    };
    const days = async (from: string, to: string) =>
      (
        await db
          .select({ d: A1.date, k: A1.kind, p: A1.part })
          .from(A1)
          .where(and(eq(A1.employeeId, kim), gte(A1.date, from), lte(A1.date, to)))
          .orderBy(A1.date, A1.part)
      ).map((x) => `${x.d.slice(8)} ${x.k} ${x.p}`);
    const pose = (date: string, kind: string, part = "journee", until?: string) =>
      setAbsence(A.ctx, { employeeId: kim, date, until, kind, part });
    await pose("2027-06-07", "maladie", "journee", "2027-06-08");
    await pose("2027-06-09", "maladie", "matin");
    await pose("2027-06-10", "repos_hebdo");
    await pose("2027-06-11", "ferie");
    const id = await ask("2027-06-07", "2027-06-12");
    const pending = async (ctx = A.ctx) => (await listAbsenceRequests(ctx, [est])).pending.find((p) => p.r.id === id)!;
    expect((await pending()).kept.map((k) => k.kind)).toEqual(["maladie", "maladie", "maladie", "ferie"]);
    // Un membre qui ne gère pas les dossiers ne lit pas le motif.
    expect((await pending({ ...A.ctx, role: "chef" })).kept[0]!.kind).toBe("absent");
    const { kept } = await decideAbsenceRequest(A.ctx, id, true, null, undefined, { holidaysOff: true });
    expect(postedAbsencesText(kept)).toBe(
      "Arrêt maladie du 07/06 au 08/06, Arrêt maladie le 09/06 (matin), Jour férié chômé le 11/06",
    );
    expect(await days("2027-06-07", "2027-06-12")).toEqual([
      "07 maladie journee",
      "08 maladie journee",
      "09 conge_paye apres_midi",
      "09 maladie matin",
      "10 conge_paye journee",
      "11 ferie journee",
      "12 conge_paye journee",
    ]);

    // Rien de libre : la demande reste en attente, l'arrêt aussi.
    const full = await ask("2027-06-07", "2027-06-08");
    await expect(decideAbsenceRequest(A.ctx, full, true)).rejects.toThrow(/Arrêt maladie du 07\/06 au 08\/06/);
    const half = await ask("2027-06-09", "2027-06-09", "matin");
    await expect(decideAbsenceRequest(A.ctx, half, true)).rejects.toThrow(/déjà une absence/);
    const [still] = await db.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.id, full));
    expect(still!.status).toBe("en_attente");
    expect(await days("2027-06-07", "2027-06-08")).toEqual(["07 maladie journee", "08 maladie journee"]);

    // Saisie directe au planning : elle remplace, mais elle le dit et le journal garde ce qui a disparu.
    const direct = await pose("2027-06-07", "conge_paye");
    expect(direct.replaced).toEqual([{ date: "2027-06-07", kind: "maladie", part: "journee" }]);
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, kim), eq(schema.auditLog.action, "absence.set")))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(JSON.stringify(log!.before)).toContain("maladie");
  });

  it("demande à décider : les collègues de la même équipe déjà absents sont nommés, pas ceux d'une autre équipe (C02-169)", async () => {
    const hire = (firstName: string, team: string, position: string) =>
      createEmployee(A.ctx, {
        establishmentId: est,
        team,
        firstName,
        birthName: "Croisé",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position,
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
    const [asker, mate, chef] = [
      (await hire("Zoé", "Salle", "Serveur")).id,
      (await hire("Milo", "Salle", "Serveur")).id,
      (await hire("Iris", "Cuisine", "Commis de cuisine")).id,
    ];
    for (const employeeId of [mate, chef])
      await setAbsence(A.ctx, {
        employeeId,
        date: "2027-09-07",
        until: "2027-09-08",
        kind: "maladie",
        part: "journee",
      });
    await setAbsence(A.ctx, { employeeId: mate, date: "2027-09-09", kind: "repos_hebdo", part: "journee" });
    await db.insert(schema.absenceRequests).values(
      [asker, chef].map((employeeId) => ({
        kind: "conge_paye" as const,
        startDate: "2027-09-06",
        endDate: "2027-09-10",
        organizationId: A.org.id,
        employeeId,
        createdBy: A.ctx.userId,
      })),
    );
    const { pending } = await listAbsenceRequests(A.ctx, [est]);
    expect(pending.find((p) => p.r.employeeId === asker)!.away).toEqual([
      { name: "Milo Croisé", from: "2027-09-07", to: "2027-09-08", waiting: false },
    ]);
    expect(pending.find((p) => p.r.employeeId === chef)!.away).toEqual([]);
  });
});

describe("jours fériés et travail de nuit (HCR, C02-229)", () => {
  it("férié travaillé à rendre, récupération déduite, repos de nuit gagné ; heures de l'autre restaurant comprises", async () => {
    const co = await createCompany(A.ctx, { legalName: "Nuits SAS" });
    const [one, two] = [
      (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar de Nuit" })).id,
      (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar du Matin" })).id,
    ];
    const { id } = await createEmployee(A.ctx, {
      establishmentId: one,
      team: "Bar",
      firstName: "Ugo",
      birthName: "Exemple",
      email: null,
      contract: { kind: "cdi", startDate: "2024-01-01", position: "Barman", weeklyHours: "39", hourlyRateGross: "13" },
    });
    const shift = (date: string, establishmentId = one) =>
      createShift(A.ctx, {
        establishmentId,
        employeeId: id,
        date,
        startTime: "18:00",
        endTime: "02:00",
        breakMinutes: 0,
      });
    // Deux semaines à trois nuits de 4 h, dont le mercredi 11 novembre ; et le 14 juillet dans l'autre restaurant.
    for (const d of ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-10", "2026-11-11", "2026-11-12"])
      await shift(d);
    await shift("2026-07-14", two);
    await setAbsence(A.ctx, { employeeId: id, date: "2026-11-17", until: "2026-11-17", kind: "recup_ferie" });
    await setAbsence(A.ctx, { employeeId: id, date: "2026-11-18", until: "2026-11-18", kind: "repos_comp_nuit" });
    const { holidays, night } = await leaveDetail(A.ctx, id, { today: TODAY });
    const state = (d: string) => holidays!.current.days.find((x) => x.date === d)?.state;
    expect([state("2026-07-14"), state("2026-11-11"), state("2026-01-01")]).toEqual([
      "travaille",
      "travaille",
      "inconnu",
    ]);
    expect(holidays!.current).toMatchObject({ worked: 2, topUp: null, takenHalves: 2, dueHalves: 2 });
    expect(night).toMatchObject({ nightMin: 7 * 240, nightWorker: true, flat: true, takenHalves: 2 });
    expect(night.quarters.map((q) => q.restMin)).toEqual([0, 0, 0, 14]);
    // Départ le 20 novembre : les fériés travaillés non rendus partent avec le solde de tout compte (C02-232).
    const left = (await balancesOnExit(A.ctx, [{ id, date: "2026-11-20" }])).get(id)!;
    expect(left).toMatchObject({ holidayHalves: 2, restMin: 0, cp: { toConfirm: true } });
    expect((await balancesOnExit(B.ctx, [{ id, date: "2026-11-20" }])).size).toBe(0);
    // Départ préparé avant la date : un congé resté posé après le 20 ne diminue pas ce qui sera payé (C02-285).
    await setAbsence(A.ctx, { employeeId: id, date: "2026-11-23", until: "2026-11-27", kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: id, date: "2026-11-30", until: "2026-11-30", kind: "recuperation" });
    expect((await balancesOnExit(A.ctx, [{ id, date: "2026-11-20" }])).get(id)).toEqual(left);
    // Repris dix jours plus tard, le mois même ou le 1er du suivant : le solde payé reste celui du départ (C02-323).
    const C = schema.employeeContracts;
    const [cdi] = await db.select().from(C).where(eq(C.employeeId, id));
    const { id: _, ...copie } = cdi!;
    await db.update(C).set({ endDate: "2026-11-20", endReason: "demission" }).where(eq(C.id, cdi!.id));
    for (const startDate of ["2026-11-25", "2026-12-01"]) {
      const [again] = await db
        .insert(C)
        .values({ ...copie, startDate })
        .returning({ id: C.id });
      expect((await balancesOnExit(A.ctx, [{ id, date: "2026-11-20" }])).get(id)!.cp!.days, startDate).toBe("87.17");
      await db.delete(C).where(eq(C.id, again!.id));
    }
    await db.update(C).set({ endDate: null, endReason: null }).where(eq(C.id, cdi!.id));
    // Le rappel de janvier porte sur l'année finie.
    const { rhWatch } = await import("@/lib/services/team/rh-overview");
    const { items } = await rhWatch(A.ctx, one, "2027-01-05", undefined, { staffOnly: true });
    expect(items.find((x) => x.key === "feries-a-verifier")?.detail).toContain("Ugo Exemple");
    const june = await rhWatch(A.ctx, one, "2026-12-01", undefined, { staffOnly: true });
    expect(june.items.some((x) => x.key === "feries-a-verifier")).toBe(false);
  });
});
