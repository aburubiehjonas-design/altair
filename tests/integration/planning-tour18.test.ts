/** Audit 360°, tour 18 (C02-082 à C02-088) : gestes de la grille du planning qui perdaient ou inventaient une information. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  createShift,
  duplicateWeek,
  moveAbsences,
  moveShift,
  setAbsence,
  setWeekPublished,
  updateShift,
  validateDay,
  validateShift,
  whoWorks,
} from "@/lib/services/team/planning";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/services/team/employee-space";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, tom: string, zoe: string;
const NEXT = addDays(mondayOf(todayParis()), 7);
const PAST = addDays(mondayOf(todayParis()), -14);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 18");
  const co = await createCompany(A.ctx, { legalName: "Tour 18 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tour 18 Paris" })).id;
  const add = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: addDays(PAST, -60),
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  tom = await add("Tom");
  zoe = await add("Zoé");
});
afterAll(async () => {
  await pool.end();
});

const shift = (date: string, x: Partial<Parameters<typeof createShift>[1]> = {}) =>
  createShift(A.ctx, {
    establishmentId: est,
    employeeId: tom,
    date,
    startTime: "10:00",
    endTime: "15:00",
    ...x,
  });
const read = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!;

describe("repas prévus", () => {
  it("un shift copié garde ses repas", async () => {
    const s = await shift(PAST, { meals: 2 });
    const copy = await moveShift(A.ctx, s.id, { date: addDays(PAST, 1), copy: true });
    expect(copy.meals).toBe(2);
  });

  it("valider la journée garde les repas prévus et complète les autres", async () => {
    const day = addDays(PAST, 2);
    const planned = await shift(day, { meals: 2 });
    const none = await shift(day, { employeeId: zoe });
    expect(await validateDay(A.ctx, est, day, { mealsPerShift: 1 })).toBe(2);
    expect((await read(planned.id)).meals).toBe(2);
    expect((await read(none.id)).meals).toBe(1);
  });
});

describe("shift validé modifié", () => {
  const base = { establishmentId: "", employeeId: "", date: "", startTime: "10:00", endTime: "15:00" };

  it("une note seule ne remplace pas les heures réelles, de nouveaux horaires oui", async () => {
    const day = addDays(PAST, 3);
    const s = await shift(day);
    await validateShift(A.ctx, s.id, { actualStart: "10:00", actualEnd: "16:30", actualBreakMinutes: "20" });
    const input = { ...base, establishmentId: est, employeeId: tom, date: day };
    const noted = await updateShift(A.ctx, s.id, { ...input, note: "Resté pour la livraison" });
    expect(noted).toMatchObject({ actualStart: "10:00", actualEnd: "16:30", actualBreakMinutes: 20 });
    const retimed = await updateShift(A.ctx, s.id, { ...input, endTime: "17:00" });
    expect(retimed).toMatchObject({ actualStart: "10:00", actualEnd: "17:00", actualBreakMinutes: 0 });
  });

  it("déplacé à un jour à venir : plus validé, repas gardés", async () => {
    const s = await shift(addDays(PAST, 4), { meals: 1 });
    await validateShift(A.ctx, s.id, { meals: 1 });
    const moved = await moveShift(A.ctx, s.id, { date: addDays(NEXT, 4) });
    expect(moved).toMatchObject({ validatedAt: null, validatedBy: null, actualStart: null, actualEnd: null, meals: 1 });
  });

  it("« Pas venu » ne suit pas le shift donné à un collègue", async () => {
    const s = await shift(addDays(PAST, 5));
    await validateShift(A.ctx, s.id, { noShow: true });
    const given = await moveShift(A.ctx, s.id, { employeeId: zoe });
    expect(given).toMatchObject({ employeeId: zoe, noShow: false, validatedAt: null });
  });
});

describe("absences", () => {
  it("copier une semaine n'ajoute pas un service couvert par une demi-journée d'absence", async () => {
    const from = addDays(NEXT, 14),
      to = addDays(NEXT, 21);
    await shift(from);
    await shift(from, { startTime: "18:00", endTime: "23:00" });
    await setAbsence(A.ctx, { employeeId: tom, date: to, kind: "conge_paye", part: "matin" });
    expect(await duplicateWeek(A.ctx, est, from, to)).toEqual({ copied: 1, skipped: 1 });
    const rows = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.employeeId, tom), eq(schema.shifts.date, to)));
    expect(rows.map((r) => r.startTime)).toEqual(["18:00"]);
  });

  it("déplacer une absence dit laquelle elle remplace", async () => {
    const day = addDays(NEXT, 28);
    await setAbsence(A.ctx, { employeeId: zoe, date: day, kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: zoe, date: addDays(day, 1), kind: "maladie" });
    const [cp] = await db
      .select()
      .from(schema.planningAbsences)
      .where(and(eq(schema.planningAbsences.employeeId, zoe), eq(schema.planningAbsences.date, day)));
    const r = await moveAbsences(A.ctx, [cp!.id], { dayOffset: 1 });
    expect(r.moved).toBe(1);
    expect(r.replaced).toEqual([{ date: addDays(day, 1), kind: "maladie", part: "journee" }]);
  });

  it("« Qui travaille » ne compte pas une personne absente", async () => {
    const day = addDays(NEXT, 35);
    await shift(day);
    await shift(day, { employeeId: zoe });
    await setAbsence(A.ctx, { employeeId: tom, date: day, kind: "maladie" });
    expect((await whoWorks(A.ctx, [est], day)).map((r) => r.s.employeeId)).toEqual([zoe]);
  });
});

describe("planning retiré", () => {
  it("prévient dans l'application le salarié qui a un accès, même sans boîte d'envoi", async () => {
    const week = addDays(NEXT, 42);
    await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, tom));
    await shift(week);
    await setWeekPublished(A.ctx, est, week, true);
    await setWeekPublished(A.ctx, est, week, false);
    const rows = await db
      .select({ title: schema.notifications.title })
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, A.ctx.userId));
    expect(rows.filter((r) => /Planning retiré/.test(r.title))).toHaveLength(1);
  });
});
