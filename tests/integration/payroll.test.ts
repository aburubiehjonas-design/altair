import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { validateShift } from "@/lib/services/team/planning-validation";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { fullWeek } from "@/lib/services/team/planning-semaine";
import { addManualEvent } from "@/lib/services/team/clock-corrections";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { payrollMonth } from "@/lib/services/team/payroll";
import { addDays } from "@/lib/team/planning";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, eva: string, max: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Paie");
  B = await makeTenant("PaieAutre");
  const co = await createCompany(A.ctx, { legalName: "Paie SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Paie" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "24", hourlyRateGross: "12" },
    })
  ).id;
  // Semaine du lundi 2 novembre 2026 : Eva 5 × 8 h validées (40 h), 2 repas ; Max 28 h prévues, dont un jour pointé 7 h 30.
  for (let i = 0; i < 5; i++) {
    const day = `2026-11-0${2 + i}`;
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: day,
      startTime: "10:00",
      endTime: "18:30",
      breakMinutes: 30,
    });
    await validateShift(A.ctx, s.id, { meals: i < 2 ? 1 : 0 });
  }
  for (let i = 0; i < 4; i++)
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: max,
      date: `2026-11-0${2 + i}`,
      startTime: "10:00",
      endTime: "17:00",
    });
  await addManualEvent(A.ctx, {
    employeeId: max,
    kind: "in",
    day: "2026-11-02",
    time: "10:00",
    reason: "Oubli de pointage",
  });
  await addManualEvent(A.ctx, {
    employeeId: max,
    kind: "out",
    day: "2026-11-02",
    time: "17:30",
    reason: "Oubli de pointage",
  });
  await setAbsence(A.ctx, { employeeId: eva, date: "2026-11-10", until: "2026-11-11", kind: "conge_paye" });
  await setAbsence(A.ctx, { employeeId: max, date: "2026-11-12", kind: "maladie", part: "matin" });
});
afterAll(async () => {
  await pool.end();
});

describe("préparation de la paie", () => {
  it("droits et cloisonnement", async () => {
    await expect(payrollMonth({ ...A.ctx, role: "staff" }, est, "2026-11")).rejects.toThrow(PermissionDeniedError);
    await expect(payrollMonth(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(payrollMonth(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
  });

  it("heures, sources, tranches HCR, repas et absences", async () => {
    const p = await payrollMonth(A.ctx, est, "2026-11");
    expect(p).toMatchObject({ from: "2026-11-02", to: "2026-12-06", weeks: 5 });
    const e = p.rows.find((r) => r.employee.id === eva)!;
    expect(e).toMatchObject({
      workedMin: 40 * 60,
      days: { validated: 5, clock: 0, planned: 0 },
      meals: 2,
      absences: { conge_paye: 2 },
    });
    expect(e.split).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: 4 * 60, ot20: 60, ot50: 0 });
    // RHP-01 : contrat 35 h → aucune heure majorée « du contrat », tout est au-delà.
    expect(e.contractOt).toMatchObject({ ot10: 0, ot20: 0, ot50: 0 });
    const m = p.rows.find((r) => r.employee.id === max)!;
    // 7 h 30 pointées + 3 × 7 h prévues = 28 h 30 ; contrat 24 h → 4 h 30 complémentaires.
    expect(m).toMatchObject({
      workedMin: 28 * 60 + 30,
      plannedMin: 28 * 60,
      days: { validated: 0, clock: 1, planned: 3 },
      absences: { maladie: 0.5 },
    });
    expect(m.split.complementary).toBe(4 * 60 + 30);
    // FIN-012 : jusqu'au dixième du contrat (2 h 24) à +10 %, le reste (2 h 06) à +25 %.
    expect(m.split).toMatchObject({ comp10: 144, comp25: 126 });
    expect(p.absenceKinds.map((k) => k.code)).toEqual(expect.arrayContaining(["conge_paye", "maladie"]));
  });

  it("pointages à valider signalés", async () => {
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, max));
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: emp!.id,
      kind: "in",
      at: new Date("2026-11-03T10:00:00+01:00"),
      day: "2026-11-03",
      source: "hors_ligne",
      status: "a_valider",
      createdBy: A.ctx.userId,
    });
    const p = await payrollMonth(A.ctx, est, "2026-11");
    expect(p.rows.find((r) => r.employee.id === max)!.pendingClock).toBe(1);
  });

  it("RH-16 : une arrivée pointée sans départ est signalée comme journée incomplète", async () => {
    await db.insert(schema.clockEvents).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: max,
      kind: "in",
      at: new Date("2026-11-05T10:00:00+01:00"),
      day: "2026-11-05",
      source: "manuel",
      status: "ok",
      createdBy: A.ctx.userId,
    });
    const p = await payrollMonth(A.ctx, est, "2026-11");
    expect(p.rows.find((r) => r.employee.id === max)!.incompleteDays).toContain("2026-11-05");
    // Coupure, départ du midi oublié (Pointeuse, tour 33) : le soir complet ne cache plus l'oubli, aucune heure n'est comptée.
    const evening = ["in", "out"].map((kind, i) => ({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: max,
      kind,
      at: new Date(`2026-11-05T${i ? "23" : "18"}:00:00+01:00`),
      day: "2026-11-05",
      source: "manuel",
      status: "ok",
      createdBy: A.ctx.userId,
    }));
    await db.insert(schema.clockEvents).values(evening);
    const q = await payrollMonth(A.ctx, est, "2026-11");
    expect(q.rows.find((r) => r.employee.id === max)!.incompleteDays).toContain("2026-11-05");
  });
});

describe("congés payés dans le seuil des heures supplémentaires (audit 360°, C02-001)", () => {
  it("3 jours de 9 h et 2 jours de congé, contrat 35 h : 41 h au seuil, 4 h à +10 % et 2 h à +20 %", async () => {
    const ida = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Ida",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    // Semaine du 30 novembre, rattachée à novembre : le congé des 3 et 4 décembre est hors du mois civil mais compte.
    for (const date of ["2026-11-30", "2026-12-01", "2026-12-02"]) {
      const s = await createShift(A.ctx, {
        establishmentId: est,
        employeeId: ida,
        date,
        startTime: "10:00",
        endTime: "19:00",
      });
      await validateShift(A.ctx, s.id, {});
    }
    await setAbsence(A.ctx, { employeeId: ida, date: "2026-12-03", until: "2026-12-04", kind: "conge_paye" });
    const r = (await payrollMonth(A.ctx, est, "2026-11")).rows.find((x) => x.employee.id === ida)!;
    expect(r).toMatchObject({ workedMin: 27 * 60, leaveThresholdMin: 14 * 60 });
    expect(r.split).toMatchObject({ ot10: 4 * 60, ot20: 2 * 60, ot50: 0 });
  });
});

describe("préparation de la paie : changements en cours de mois", () => {
  it("avenant en cours de mois : le seuil des heures complémentaires suit le contrat de chaque semaine", async () => {
    const ana = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Ana",
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "24",
          hourlyRateGross: "12",
        },
      })
    ).id;
    const [c24] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, ana));
    await addContract(A.ctx, ana, {
      kind: "cdi",
      startDate: "2026-11-16",
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "12",
      amendsId: c24!.id,
      retroReason: "Avenant saisi après coup (test)",
    });
    // Semaine du 2 novembre (contrat 24 h) : 5 × 6 h = 30 h → 6 h complémentaires. Semaine du 16 (contrat 35 h) : 30 h → aucune.
    for (const date of [
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
    ]) {
      await createShift(A.ctx, { establishmentId: est, employeeId: ana, date, startTime: "10:00", endTime: "16:00" });
    }
    const r = (await payrollMonth(A.ctx, est, "2026-11")).rows.find((x) => x.employee.id === ana)!;
    expect(r.workedMin).toBe(60 * 60);
    expect(r.split.complementary).toBe(6 * 60);
    expect(r.contract?.weeklyHours).toBe("35.00");
  });

  it("salarié muté vers un autre établissement : ses heures restent dans la paie de l'établissement d'origine", async () => {
    const leo = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Léo",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Commis",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: leo,
      date: "2026-11-09",
      startTime: "10:00",
      endTime: "17:00",
    });
    await validateShift(A.ctx, s.id, {});
    await db.update(schema.employees).set({ establishmentId: est2 }).where(eq(schema.employees.id, leo));
    const r = (await payrollMonth(A.ctx, est, "2026-11")).rows.find((x) => x.employee.id === leo);
    expect(r).toMatchObject({ workedMin: 7 * 60, days: { validated: 1 } });
    expect((await payrollMonth(A.ctx, est2, "2026-11")).rows.find((x) => x.employee.id === leo)).toBeUndefined();
  });

  it("FIN-012 : semaine faite dans deux établissements de la même société, heures majorées là où elles tombent", async () => {
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    // Semaine du 23 novembre : 2 × 10 h à la Brasserie (lundi, mardi), puis 3 × 8 h 20 au Bistrot (mercredi à vendredi) = 45 h.
    // (Mutée au Bistrot le mercredi : le planning n'accepte que l'établissement de rattachement.)
    for (const [date, e, end] of [
      ["2026-11-23", est, "20:00"],
      ["2026-11-24", est, "20:00"],
      ["2026-11-25", est2, "18:20"],
      ["2026-11-26", est2, "18:20"],
      ["2026-11-27", est2, "18:20"],
    ] as const) {
      if (e === est2 && date === "2026-11-25")
        await db.update(schema.employees).set({ establishmentId: est2 }).where(eq(schema.employees.id, zoe));
      const s = await createShift(A.ctx, {
        establishmentId: e,
        employeeId: zoe,
        date,
        startTime: "10:00",
        endTime: end,
      });
      await validateShift(A.ctx, s.id, {});
    }
    const a = (await payrollMonth(A.ctx, est, "2026-11")).rows.find((x) => x.employee.id === zoe)!;
    expect(a).toMatchObject({ workedMin: 20 * 60, elsewhereMin: 25 * 60 });
    expect(a.split).toEqual({ complementary: 0, comp10: 0, comp25: 0, ot10: 0, ot20: 0, ot50: 0 });
    const b = (await payrollMonth(A.ctx, est2, "2026-11")).rows.find((x) => x.employee.id === zoe)!;
    // 45 h dans la semaine : 4 h à +10 %, 4 h à +20 %, 2 h à +50 %, toutes faites au Bistrot.
    expect(b).toMatchObject({ workedMin: 25 * 60, elsewhereMin: 20 * 60 });
    expect(b.split).toMatchObject({ ot10: 4 * 60, ot20: 4 * 60, ot50: 2 * 60 });
  });

  it("FIN-012 : un planning non validé de l'autre établissement ne déplace pas le seuil des heures supplémentaires, il est signalé", async () => {
    const max = (
      await createEmployee(A.ctx, {
        establishmentId: est2,
        team: "Salle",
        firstName: "Max",
        birthName: "Essai",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    // Semaine du 16 novembre : 3 shifts de 10 h planifiés au Bistrot (lundi à mercredi), jamais validés ni pointés,
    // puis mutation à la Brasserie : 2 × 10 h validées (jeudi, vendredi).
    for (const date of ["2026-11-16", "2026-11-17", "2026-11-18"])
      await createShift(A.ctx, { establishmentId: est2, employeeId: max, date, startTime: "10:00", endTime: "20:00" });
    await db.update(schema.employees).set({ establishmentId: est }).where(eq(schema.employees.id, max));
    for (const date of ["2026-11-19", "2026-11-20"])
      await validateShift(
        A.ctx,
        (
          await createShift(A.ctx, {
            establishmentId: est,
            employeeId: max,
            date,
            startTime: "10:00",
            endTime: "20:00",
          })
        ).id,
        {},
      );
    const a = (await payrollMonth(A.ctx, est, "2026-11")).rows.find((x) => x.employee.id === max)!;
    expect(a).toMatchObject({ workedMin: 20 * 60, elsewhereMin: 0, elsewherePendingMin: 30 * 60 });
    expect(a.split).toMatchObject({ ot10: 0, ot20: 0, ot50: 0 });
  });

  it("avenant en milieu de semaine : le seuil suit le contrat de chaque jour, partout pareil, et c'est signalé (C02-182)", async () => {
    const start = { kind: "cdi", startDate: "2026-01-05", position: "Serveur", hourlyRateGross: "13" } as const;
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Avenant",
      birthName: "Essai",
      contract: { ...start, weeklyHours: "39" },
    });
    const [first] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id));
    // De 39 h à 24 h le jeudi 17 septembre 2026 ; 35 h faites cette semaine-là, 28 h la suivante.
    await addContract(A.ctx, id, {
      ...start,
      startDate: "2026-09-17",
      weeklyHours: "24",
      amendsId: first!.id,
      retroReason: "Passage à temps partiel",
    });
    const work = async (date: string) =>
      validateShift(
        A.ctx,
        (await createShift(A.ctx, { establishmentId: est, employeeId: id, date, startTime: "10:00", endTime: "17:00" }))
          .id,
        {},
      );
    for (const d of ["14", "15", "16", "17", "18", "21", "22", "23", "24"]) await work(`2026-09-${d}`);
    const seuil = Math.round(((39 * 3 + 24 * 4) * 60) / 7); // 30 h 26
    const row = (await payrollMonth(A.ctx, est, "2026-09")).rows.find((r) => r.employee.id === id)!;
    expect(row.split.complementary).toBe(35 * 60 - seuil + 4 * 60);
    expect(row.mixedWeeks).toEqual(["2026-09-14"]);
    const { days } = await payrollCostInputs(A.ctx, [est], { from: "2026-09-14", to: "2026-09-27" });
    const seuils = days
      .filter((d) => d.employeeId === id)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => d.contractWeeklyMinutes);
    expect(seuils).toEqual([...Array(5).fill(seuil), ...Array(4).fill(24 * 60)]);
    const check = (await monthCloseView(A.ctx, est, "2026-09")).checks.find((c) => c.key === "avenant-semaine");
    expect(check?.detail).toContain("Avenant Essai (semaine du 14/09)");
  });

  it("stagiaire : heures comptées sans majoration, dépassement de la convention signalé (C02-258)", async () => {
    const add = async (firstName: string, kind: "stage" | "cdd") =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Essai",
          contract: {
            kind,
            startDate: "2026-08-03",
            endDate: "2026-09-30",
            position: "Serveur",
            weeklyHours: "20",
            hourlyRateGross: "12.50",
            ...(kind === "cdd" ? { cddReason: "accroissement" as const } : { internTutor: "Paul Martin" }),
          },
        })
      ).id;
    const intern = await add("Stage", "stage"),
      worker = await add("Partiel", "cdd");
    for (const employeeId of [intern, worker])
      for (const d of ["14", "15", "16", "17", "18"]) {
        const s = await createShift(A.ctx, {
          establishmentId: est,
          employeeId,
          date: `2026-09-${d}`,
          startTime: "09:00",
          endTime: "14:00",
        });
        await validateShift(A.ctx, s.id, { actualStart: "09:00", actualEnd: "14:00" });
      }
    const { rows } = await payrollMonth(A.ctx, est, "2026-09");
    const of = (id: string) => rows.find((r) => r.employee.id === id)!;
    expect(of(worker).split.complementary).toBeGreaterThan(0);
    expect(of(intern)).toMatchObject({ split: { complementary: 0, ot10: 0 } });
    expect(of(intern).workedMin).toBe(of(worker).workedMin);
    expect(of(intern).legalOvers).toEqual([
      { kind: "stage", date: "2026-09-14", minutes: of(intern).workedMin, limit: 20 * 60 },
    ]);
    const { days } = await payrollCostInputs(A.ctx, [est], { from: "2026-09-14", to: "2026-09-20" });
    expect(days.find((d) => d.employeeId === intern)?.flatRate).toBe(true);
  });

  it("forfait en jours : aucune heure supplémentaire à payer ; heures faites hors limites signalées (C02-210, C02-213)", async () => {
    const contract = { kind: "cdi", startDate: "2026-01-05", position: "Directeur", hourlyRateGross: "20" } as const;
    const add = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Essai",
          contract: { ...contract, weeklyHours: "39" },
        })
      ).id;
    const heures = await add("Heures"),
      jours = await add("Forfait");
    await db
      .update(schema.employeeContracts)
      .set({ timeMeasure: "jours", category: "cadre" })
      .where(eq(schema.employeeContracts.employeeId, jours));
    // Prévu 10 h - 18 h (40 h), fait 10 h - 21 h (55 h) : le planning seul ne montrait aucun dépassement.
    for (const employeeId of [heures, jours])
      for (const d of ["07", "08", "09", "10", "11"]) {
        const s = await createShift(A.ctx, {
          establishmentId: est,
          employeeId,
          date: `2026-09-${d}`,
          startTime: "10:00",
          endTime: "18:00",
        });
        await validateShift(A.ctx, s.id, { actualStart: "10:00", actualEnd: "21:00" });
      }
    const { rows } = await payrollMonth(A.ctx, est, "2026-09");
    const of = (id: string) => rows.find((r) => r.employee.id === id)!;
    expect(of(heures).split.ot50).toBeGreaterThan(0);
    expect(of(heures).legalOvers).toEqual([{ kind: "semaine", date: "2026-09-07", minutes: 55 * 60, limit: 48 * 60 }]);
    expect([of(heures).contract?.inDays, of(jours).contract?.inDays]).toEqual([false, true]);
    expect(of(jours)).toMatchObject({ workedMin: 55 * 60, legalOvers: [], split: { ot10: 0, ot20: 0, ot50: 0 } });
    const view = await monthCloseView(A.ctx, est, "2026-09");
    expect(view.checks.find((c) => c.key === "durees-legales")?.detail).toContain(
      "Heures Essai : 55h la semaine du 07/09",
    );
    // Partout ailleurs : ni majoration dans le coût, ni écart au contrat (C02-214, C02-215).
    const { days } = await payrollCostInputs(A.ctx, [est], { from: "2026-09-07", to: "2026-09-13" });
    const flat = (id: string) => [...new Set(days.filter((d) => d.employeeId === id).map((d) => d.flatRate))];
    expect([flat(heures), flat(jours)]).toEqual([[false], [true]]);
    const week = await fullWeek(A.ctx, est, "2026-09-07", db);
    const line = (id: string) => week.rows.find((r) => r.employee.id === id)!;
    expect(line(heures).contractMinutes).toBe(39 * 60);
    expect(line(jours)).toMatchObject({ contractMinutes: null, diffMinutes: null });
    const bank = (await hourBankBalances(A.ctx, est, "2026-09-12")).map((x) => x.id);
    expect([bank.includes(heures), bank.includes(jours)]).toEqual([true, false]);
    // Dimanche 6 septembre fini à 1 h, compté en août : le repos avant le lundi 7 est court (C02-216).
    const sunday = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: heures,
      date: "2026-09-06",
      startTime: "18:00",
      endTime: "01:00",
    });
    await validateShift(A.ctx, sunday.id, {});
    const again = (await payrollMonth(A.ctx, est, "2026-09")).rows.find((r) => r.employee.id === heures)!;
    expect(again.workedMin).toBe(55 * 60);
    expect(again.legalOvers).toContainEqual({ kind: "repos", date: "2026-09-07", minutes: 9 * 60, limit: 11 * 60 });
  });

  it("temps partiel dépassé et moyenne de 12 semaines, lus sur les heures faites (C02-217, C02-219)", async () => {
    const add = async (firstName: string, weeklyHours: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Moyenne",
          contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", hourlyRateGross: "14", weeklyHours },
        })
      ).id;
    const partiel = await add("Partiel", "24"),
      long = await add("Long", "39"),
      back = await add("Retour", "39"),
      habitue = await add("Habituel", "24");
    const day = (employeeId: string, date: string, endTime: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId,
      team: "Salle",
      date,
      startTime: "10:00",
      endTime,
      breakMinutes: 0,
      validatedAt: new Date(`${date}T22:00:00Z`),
      createdBy: A.ctx.userId,
    });
    // 47 h par semaine pendant 12 semaines (jamais 48 h), la dernière commence le lundi 7 septembre.
    const weeks = Array.from({ length: 12 }, (_, i) => addDays("2026-09-07", -7 * i));
    await db.insert(schema.shifts).values([
      ...weeks.flatMap((m) => [0, 1, 2, 3, 4].map((i) => day(long, addDays(m, i), i === 4 ? "17:00" : "20:00"))),
      // Congé, puis 11 semaines de 48 h, puis 43 h : la semaine courte fait sortir le congé de la moyenne (CA02-93).
      ...weeks.flatMap((m, w) =>
        [0, 1, 2, 3, 4].map((i) => day(back, addDays(m, i), i < 4 ? "20:00" : w === 0 ? "13:00" : "18:00")),
      ),
      ...[0, 1, 2, 3].map((i) => day(partiel, addDays("2026-09-07", i), "18:30")),
      // 27 h par semaine pour 24 h au contrat, 6 semaines, 3 de congé, 6 semaines (C02-233).
      ...Array.from({ length: 15 }, (_, i) => i)
        .filter((i) => i < 6 || i > 8)
        .flatMap((w) => [0, 1, 2].map((i) => day(habitue, addDays("2026-09-07", i - 7 * w), "19:00"))),
    ]);
    const { rows } = await payrollMonth(A.ctx, est, "2026-09");
    const of = (id: string) => rows.find((r) => r.employee.id === id)!.legalOvers;
    // Services de 8 h 30 et de 10 h sans pause notée : un rappel, sans changer les heures (C02-221).
    const view = await monthCloseView(A.ctx, est, "2026-09");
    const pauses = view.checks.find((c) => c.key === "pauses");
    expect(pauses).toMatchObject({ severity: "bleu" });
    expect(pauses?.detail).toContain("Partiel Moyenne (4 jours)");
    expect(of(partiel)).toEqual([{ kind: "partiel", date: "2026-09-07", minutes: 34 * 60, limit: 32 * 60 }]);
    expect(of(habitue)).toEqual([{ kind: "partiel_habituel", date: "2026-09-07", minutes: 27 * 60, limit: 24 * 60 }]);
    expect(view.checks.find((c) => c.key === "temps-partiel-habituel")).toMatchObject({
      detail: expect.stringContaining("Habituel Moyenne : 27h par semaine en moyenne pour 24h au contrat"),
      href: `/equipe/${habitue}?onglet=contrats`,
    });
    expect(of(back)).toEqual([{ kind: "moyenne", date: "2026-09-07", minutes: 47 * 60 + 35, limit: 46 * 60 }]);
    expect(of(long)).toEqual([{ kind: "moyenne", date: "2026-09-07", minutes: 47 * 60, limit: 46 * 60 }]);
  });

  it("deux sociétés du groupe : les 48 h s'additionnent, les heures supplémentaires non (C02-295)", async () => {
    const co2 = await createCompany(A.ctx, { legalName: "Deuxième SAS" });
    const autre = (await createEstablishment(A.ctx, { companyId: co2.id, name: "Café Paie" })).id;
    const nora = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Nora",
        birthName: "Prêtée",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveuse",
          weeklyHours: "39",
          hourlyRateGross: "13",
        },
      })
    ).id;
    const shift = (establishmentId: string, date: string, startTime: string, endTime: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId,
      employeeId: nora,
      team: "Salle",
      date,
      startTime,
      endTime,
      breakMinutes: 0,
      validatedAt: new Date(`${date}T22:00:00Z`),
      createdBy: A.ctx.userId,
    });
    // 45 h ici, 6 h le samedi dans le café de l'autre société : 51 h dans la semaine.
    await db
      .insert(schema.shifts)
      .values([
        ...["05", "06", "07", "08", "09"].map((d) => shift(est, `2026-10-${d}`, "10:00", "19:00")),
        shift(autre, "2026-10-10", "10:00", "16:00"),
      ]);
    const semaine = { kind: "semaine", date: "2026-10-05", minutes: 51 * 60, limit: 48 * 60 };
    const row = async (ctx: typeof A.ctx, e: string) =>
      (await payrollMonth(ctx, e, "2026-10")).rows.find((r) => r.employee.id === nora)!;
    // Les heures et les majorations de chaque société restent les siennes.
    expect(await row(A.ctx, est)).toMatchObject({
      workedMin: 45 * 60,
      elsewhereMin: 0,
      legalOvers: [semaine],
      legalAcross: true,
    });
    expect(await row(A.ctx, autre)).toMatchObject({ workedMin: 6 * 60, elsewhereMin: 0, legalOvers: [semaine] });
    expect((await row(A.ctx, est)).split).toMatchObject((await row({ ...A.ctx, establishmentIds: [est] }, est)).split);
    // Un compte limité à ce restaurant n'apprend rien des heures faites ailleurs.
    expect(await row({ ...A.ctx, establishmentIds: [est] }, est)).toMatchObject({ legalOvers: [], legalAcross: false });
    const detail = (await monthCloseView(A.ctx, est, "2026-10")).checks.find((c) => c.key === "durees-legales")?.detail;
    expect(detail).toContain("Nora Prêtée (tous restaurants compris) : 51h la semaine du 05/10");
    const week = await fullWeek(A.ctx, est, "2026-10-05", db);
    expect(week.alerts.filter((a) => a.employeeId === nora).map((a) => a.message)).toContain(
      "51h planifiées (tous restaurants compris) : 48 h maximum par semaine",
    );
    // Écart de la semaine : le contrat entier contre toutes ses heures, dans chaque restaurant (C02-296).
    const ligne = async (e: string) =>
      (await fullWeek(A.ctx, e, "2026-10-05", db)).rows.find((r) => r.employee.id === nora);
    expect(await ligne(est)).toMatchObject({ minutes: 45 * 60, elsewhereMinutes: 6 * 60, diffMinutes: 12 * 60 });
    // Compte limité à ce restaurant : l'écart reste juste, les heures de l'autre ne sont pas détaillées.
    const vuIci = (await fullWeek({ ...A.ctx, establishmentIds: [est] }, est, "2026-10-05", db)).rows;
    expect(vuIci.find((r) => r.employee.id === nora)).toMatchObject({ elsewhereMinutes: null, diffMinutes: 12 * 60 });
    expect(await ligne(autre)).toMatchObject({ minutes: 6 * 60, elsewhereMinutes: 45 * 60, diffMinutes: 12 * 60 });
  });

  it("deux services faits qui se chevauchent : signalés, les heures ne changent pas (C02-299)", async () => {
    const add = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Double",
          contract: {
            kind: "cdi",
            startDate: "2026-01-01",
            position: "Serveuse",
            weeklyHours: "35",
            hourlyRateGross: "13",
          },
        })
      ).id;
    const [lea, zoe] = [await add("Léa"), await add("Zoé")];
    const service = async (employeeId: string, startTime: string, endTime: string, actualEnd = endTime) => {
      const s = await createShift(A.ctx, { establishmentId: est, employeeId, date: "2026-10-13", startTime, endTime });
      await validateShift(A.ctx, s.id, { actualStart: startTime, actualEnd });
    };
    // Le midi de Léa est corrigé à 18 h 30 alors que son soir commence à 18 h.
    await service(lea, "10:00", "15:00", "18:30");
    await service(lea, "18:00", "22:00");
    await service(zoe, "10:00", "15:00", "18:00");
    await service(zoe, "18:00", "22:00");
    const { rows } = await payrollMonth(A.ctx, est, "2026-10");
    const of = (id: string) => rows.find((r) => r.employee.id === id)!;
    expect(of(lea)).toMatchObject({ workedMin: 12.5 * 60, doubledDays: [{ date: "2026-10-13", minutes: 30 }] });
    expect(of(zoe).doubledDays).toEqual([]);
    const check = (await monthCloseView(A.ctx, est, "2026-10")).checks.find((c) => c.key === "heures-double");
    expect(check).toMatchObject({ severity: "rouge", href: `/pointeuse/emargement?e=${est}&d=2026-10-13` });
    expect(check!.detail).toMatch(/^Léa Double : 0h30 le 13\/10\. Deux services/);
    // Le second service de Zoé est dans un autre restaurant : l'alerte le dit, l'émargement d'ici n'en montre qu'un (C02-301).
    const co = await createCompany(A.ctx, { legalName: "Troisième SAS" });
    const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar Paie" })).id;
    const a = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: zoe,
      date: "2026-10-14",
      startTime: "10:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, a.id, { actualStart: "10:00", actualEnd: "15:00" });
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: autre,
      employeeId: zoe,
      team: "Salle",
      date: "2026-10-14",
      startTime: "14:00",
      endTime: "18:00",
      breakMinutes: 0,
      validatedAt: new Date("2026-10-14T22:00:00Z"),
      createdBy: A.ctx.userId,
    });
    const zoeIn = async (ctx: typeof A.ctx) =>
      (await payrollMonth(ctx, est, "2026-10")).rows.find((r) => r.employee.id === zoe)!.doubledDays;
    expect(await zoeIn(A.ctx)).toEqual([{ date: "2026-10-14", minutes: 60, across: true }]);
    expect(await zoeIn({ ...A.ctx, establishmentIds: [est] })).toEqual([]);
    const both = (await monthCloseView(A.ctx, est, "2026-10")).checks.find((c) => c.key === "heures-double");
    expect(both!.detail).toContain("Zoé Double : 1h le 14/10 avec un service dans un autre restaurant");
  });
});
