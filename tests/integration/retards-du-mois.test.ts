/** Retards du mois (audit 360°, C02-014) : tolérance, coupure, correction du responsable, « Pas venu », droits. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { validateShift } from "@/lib/services/team/planning-validation";
import { latenessOfMonth, presenceKnownInMonth } from "@/lib/services/team/lateness";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string;
const now = new Date("2026-12-23T12:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retards");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Retards SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Retards Paris" })).id;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const shift = (date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId: lina, date, startTime, endTime });
/** Heure de Paris en décembre = UTC + 1. */
const punch = (day: string, kind: "in" | "out", hhmm: string) =>
  db.insert(schema.clockEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId: lina,
    day,
    kind,
    at: new Date(`${day}T${hhmm}:00+01:00`),
    source: "borne",
    status: "ok",
    createdBy: A.ctx.userId,
  });

describe("retards du mois", () => {
  it("sans aucun pointage ni shift validé, les retards sont inconnus, pas absents (C11-092)", async () => {
    await shift("2026-11-10", "10:00", "14:00");
    expect(await latenessOfMonth(A.ctx, est, "2026-11", { now })).toEqual([]);
    expect(await presenceKnownInMonth(A.ctx, est, "2026-11")).toBe(false);
    await punch("2026-11-10", "in", "10:00");
    expect(await presenceKnownInMonth(A.ctx, est, "2026-11")).toBe(true);
    await expect(presenceKnownInMonth(B.ctx, est, "2026-11")).rejects.toThrow();
  });

  it("coupure : chaque arrivée est comparée à son service ; 5 minutes sont tolérées", async () => {
    await shift("2026-12-08", "10:00", "14:00");
    await shift("2026-12-08", "18:00", "22:00");
    await punch("2026-12-08", "in", "10:05");
    await punch("2026-12-08", "out", "14:00");
    await punch("2026-12-08", "in", "18:12");
    await punch("2026-12-08", "out", "22:00");
    const [l] = await latenessOfMonth(A.ctx, est, "2026-12", { now });
    expect(l).toMatchObject({ name: "Lina Exemple", totalMinutes: 12, noShows: [] });
    expect(l!.late).toEqual([{ date: "2026-12-08", planned: "18:00", arrived: "18:12", minutes: 12 }]);
  });

  it("heures validées par le responsable : elles remplacent le pointage ; « Pas venu » compté à part", async () => {
    const s = await shift("2026-12-09", "10:00", "14:00");
    await punch("2026-12-09", "in", "10:40");
    await punch("2026-12-09", "out", "14:00");
    expect((await latenessOfMonth(A.ctx, est, "2026-12", { now }))[0]!.late).toHaveLength(2);
    await validateShift(A.ctx, s.id, { actualStart: "10:00", actualEnd: "14:00", actualBreakMinutes: 0 });
    expect((await latenessOfMonth(A.ctx, est, "2026-12", { now }))[0]!.late).toHaveLength(1);
    const absent = await shift("2026-12-10", "10:00", "14:00");
    await validateShift(A.ctx, absent.id, { noShow: true });
    expect((await latenessOfMonth(A.ctx, est, "2026-12", { now }))[0]!.noShows).toEqual(["2026-12-10"]);
  });

  it("services autour de 5 h : 4 h 55 pour 5 h 30 est une avance, 5 h 20 pour 4 h 45 un retard (C02-021)", async () => {
    const early = await shift("2025-11-04", "05:30", "12:00");
    await validateShift(A.ctx, early.id, { actualStart: "04:55", actualEnd: "12:00", actualBreakMinutes: 0 });
    const late = await shift("2025-11-05", "04:45", "12:00");
    await validateShift(A.ctx, late.id, { actualStart: "05:20", actualEnd: "12:00", actualBreakMinutes: 0 });
    const [l] = await latenessOfMonth(A.ctx, est, "2025-11", { now });
    expect(l!.late).toEqual([{ date: "2025-11-05", planned: "04:45", arrived: "05:20", minutes: 35 }]);
  });

  it("en avance ou sans pointage : pas un retard ; mois vide : rien", async () => {
    await shift("2026-12-11", "10:00", "14:00");
    await punch("2026-12-11", "in", "09:30");
    await punch("2026-12-11", "out", "14:00");
    await shift("2026-12-12", "10:00", "14:00");
    expect((await latenessOfMonth(A.ctx, est, "2026-12", { now }))[0]!.late).toHaveLength(1);
    expect(await latenessOfMonth(A.ctx, est, "2026-11", { now })).toEqual([]);
  });

  it("absent le matin, service jusqu'au soir : attendu à 14 h, comme à la borne (C02-284)", async () => {
    const day = async (date: string, part: string, arrived: string) => {
      await shift(date, "10:00", "19:00");
      await setAbsence(A.ctx, { employeeId: lina, date, kind: "conge_paye", part });
      await punch(date, "in", arrived);
      await punch(date, "out", "19:00");
    };
    await day("2026-02-06", "matin", "14:40");
    await day("2026-02-07", "matin", "14:00");
    // Venu quand même un jour de congé entier : jamais en retard.
    await day("2026-02-08", "journee", "15:00");
    const [l] = await latenessOfMonth(A.ctx, est, "2026-02", { now });
    expect(l!.late).toEqual([{ date: "2026-02-06", planned: "14:00", arrived: "14:40", minutes: 40 }]);
  });

  it("sans le droit de gérer la pointeuse, ou autre organisation : refusé", async () => {
    await expect(latenessOfMonth({ ...A.ctx, role: "viewer" }, est, "2026-12")).rejects.toThrow();
    await expect(latenessOfMonth(B.ctx, est, "2026-12")).rejects.toThrow();
  });
});
