import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { dstWeekendDays, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// Compteurs d'heures du planning (audit performance v0.646) : l'addition par semaine se fait dans la base ; les
// week-ends de changement d'heure restent calculés ligne à ligne (temps écoulé). Mêmes résultats qu'avant.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autumn: string, spring: string;

type Row = {
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes?: number;
  actualStart?: string;
  actualEnd?: string;
  actualBreakMinutes?: number;
  noShow?: boolean;
  validated?: boolean;
};
const AUTUMN: Row[] = [
  { date: "2026-10-20", startTime: "09:00", endTime: "17:00", breakMinutes: 30 }, // 450
  { date: "2026-10-21", startTime: "20:00", endTime: "02:00" }, // 360 (finit le lendemain)
  {
    date: "2026-10-22",
    startTime: "09:00",
    endTime: "17:00",
    actualStart: "09:15",
    actualEnd: "18:00",
    actualBreakMinutes: 45,
    validated: true,
  }, // 480
  { date: "2026-10-23", startTime: "09:00", endTime: "17:00", noShow: true, validated: true }, // 0
  { date: "2026-10-24", startTime: "20:00", endTime: "04:00", validated: true }, // 540 : nuit du passage à l'heure d'hiver
  { date: "2026-10-25", startTime: "01:00", endTime: "05:00", validated: true }, // 300 : dimanche du passage
  { date: "2026-10-24", startTime: "12:00", endTime: "15:00" }, // 180 : planifié, heures murales
  { date: "2026-10-27", startTime: "10:00", endTime: "15:00" }, // 300
];
const SPRING: Row[] = [
  { date: "2026-03-24", startTime: "18:00", endTime: "23:30", breakMinutes: 15, validated: true }, // 315
  { date: "2026-03-28", startTime: "20:00", endTime: "04:00", validated: true }, // 420 : nuit du passage à l'heure d'été
  { date: "2026-03-29", startTime: "20:00", endTime: "04:00", validated: true }, // 480 : le lendemain, plus de changement
];
const insert = (employeeId: string, rows: Row[]) =>
  db.insert(schema.shifts).values(
    rows.map((r) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId,
      team: "Salle",
      date: r.date,
      startTime: r.startTime,
      endTime: r.endTime,
      breakMinutes: r.breakMinutes ?? 0,
      actualStart: r.actualStart ?? null,
      actualEnd: r.actualEnd ?? null,
      actualBreakMinutes: r.actualBreakMinutes ?? null,
      noShow: r.noShow ?? false,
      validatedAt: r.validated ? new Date("2026-11-01T10:00:00Z") : null,
      createdBy: A.ctx.userId,
    })),
  );
// Référence : la règle ligne à ligne (celle d'avant l'addition dans la base).
const reference = (rows: Row[]) =>
  rows.reduce((n, r) => {
    const s = {
      date: r.date,
      startTime: r.startTime,
      endTime: r.endTime,
      breakMinutes: r.breakMinutes ?? 0,
      actualStart: r.actualStart ?? null,
      actualEnd: r.actualEnd ?? null,
      actualBreakMinutes: r.actualBreakMinutes ?? null,
      noShow: r.noShow ?? false,
      validatedAt: r.validated ? new Date() : null,
    };
    return n + (s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s));
  }, 0);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Compteurs");
  const co = await createCompany(A.ctx, { legalName: "Compteurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Compteurs Paris" })).id;
  const mk = async (firstName: string, startDate: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Exemple",
        contract: { kind: "cdi", startDate, position: "Équipier", weeklyHours: "35", hourlyRateGross: "13" },
      })
    ).id;
  autumn = await mk("Automne", "2026-10-19");
  spring = await mk("Printemps", "2026-03-23");
  await insert(autumn, AUTUMN);
  await insert(spring, SPRING);
});
afterAll(async () => {
  await pool.end();
});

describe("compteurs d'heures du planning", () => {
  it("jours à part : veille et jour de chaque changement d'heure", () => {
    expect(dstWeekendDays("2026-01-01", "2026-12-31")).toEqual([
      "2026-03-28",
      "2026-03-29",
      "2026-10-24",
      "2026-10-25",
    ]);
    expect(dstWeekendDays("2026-04-01", "2026-10-24")).toEqual(["2026-10-24"]);
  });

  it("passage à l'heure d'hiver : temps écoulé pour les shifts validés, heures murales sinon", async () => {
    expect(reference(AUTUMN)).toBe(450 + 360 + 480 + 0 + 540 + 300 + 180 + 300);
    const b = await cumulativeBalances(A.ctx, est, "2026-10-26");
    // Deux semaines de 35 h dues (19/10 et 26/10).
    expect(b.get(autumn)).toEqual({ minutes: reference(AUTUMN) - 2 * 35 * 60, since: "2026-10-19" });
    // Semaine précédente seule : le shift du 27/10 ne compte pas.
    const first = await cumulativeBalances(A.ctx, est, "2026-10-19");
    expect(first.get(autumn)).toEqual({ minutes: reference(AUTUMN.slice(0, 7)) - 35 * 60, since: "2026-10-19" });
  });

  it("passage à l'heure d'été : une heure de moins la nuit du changement", async () => {
    expect(reference(SPRING)).toBe(315 + 420 + 480);
    const b = await cumulativeBalances(A.ctx, est, "2026-03-23");
    expect(b.get(spring)).toEqual({ minutes: reference(SPRING) - 35 * 60, since: "2026-03-23" });
  });

  it("journée pointée pas encore validée : heures pointées, comme la paie (K-830)", async () => {
    const before = (await cumulativeBalances(A.ctx, est, "2026-10-26")).get(autumn)!.minutes;
    const punch = (day: string, kind: "in" | "out", at: string, status = "ok") =>
      db.insert(schema.clockEvents).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: autumn,
        kind,
        at: new Date(at),
        day,
        source: "borne",
        status,
        createdBy: A.ctx.userId,
      });
    // Prévu 5 h le 27/10, pointé 7 h : + 2 h.
    await punch("2026-10-27", "in", "2026-10-27T10:00:00+01:00");
    await punch("2026-10-27", "out", "2026-10-27T17:00:00+01:00");
    // Journée validée (8 h) : le pointage ne change rien.
    await punch("2026-10-22", "in", "2026-10-22T09:00:00+02:00");
    await punch("2026-10-22", "out", "2026-10-22T12:00:00+02:00");
    // Venu sans être prévu : + 3 h.
    await punch("2026-10-28", "in", "2026-10-28T18:00:00+01:00");
    await punch("2026-10-28", "out", "2026-10-28T21:00:00+01:00");
    // Pas de départ pointé, ou pointage à valider : les heures prévues restent.
    await punch("2026-10-20", "in", "2026-10-20T09:00:00+02:00");
    await punch("2026-10-21", "in", "2026-10-21T20:00:00+02:00", "a_valider");
    await punch("2026-10-21", "out", "2026-10-21T21:00:00+02:00", "a_valider");
    const after = (await cumulativeBalances(A.ctx, est, "2026-10-26")).get(autumn)!.minutes;
    expect(after - before).toBe(5 * 60);
  });

  it("chiffre gardé en mémoire : juste après un shift modifié, ajouté, supprimé, et pour chaque semaine affichée (C10-006)", async () => {
    const S = schema.shifts;
    const minutes = async (week = "2026-10-26") => (await cumulativeBalances(A.ctx, est, week)).get(spring)!.minutes;
    const start = await minutes();
    expect(await minutes()).toBe(start);
    const row = {
      team: "Salle",
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      createdBy: A.ctx.userId,
      breakMinutes: 0,
    };
    const [added] = await db
      .insert(S)
      .values({ ...row, employeeId: spring, date: "2026-10-27", startTime: "10:00", endTime: "14:00" })
      .returning({ id: S.id });
    expect(await minutes()).toBe(start + 4 * 60);
    // Semaine d'avant : le shift ajouté n'y compte pas, la mémoire est la même pour toute l'année.
    expect((await minutes("2026-10-19")) - (start + 35 * 60)).toBe(0);
    await db.update(S).set({ endTime: "16:00" }).where(eq(S.id, added!.id));
    expect(await minutes()).toBe(start + 6 * 60);
    await db.update(S).set({ noShow: true, validatedAt: new Date() }).where(eq(S.id, added!.id));
    expect(await minutes()).toBe(start);
    // Suppression et ajout dans la même transaction : même nombre de lignes, chiffre à jour quand même.
    await db.transaction(async (tx) => {
      await tx.delete(S).where(eq(S.id, added!.id));
      await tx
        .insert(S)
        .values({ ...row, employeeId: spring, date: "2026-10-28", startTime: "08:00", endTime: "09:00" });
    });
    expect(await minutes()).toBe(start + 60);
  });
});
