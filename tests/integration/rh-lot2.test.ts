import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { punch } from "@/lib/services/clock";
import { matchingShifts, validateMatching } from "@/lib/services/emargement";
import { runMissedClockAlerts } from "@/lib/services/missed-clock";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (audit RH lot 2 : R-17 et R-18).
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string, bob: string, cyd: string;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const contract = { kind: "cdi" as const, startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" };
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot2");
  B = await makeTenant("Voisin2");
  const co = await createCompany(A.ctx, { legalName: "Lot2 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lot2 Paris" })).id;
  ana = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Ana", birthName: "Exemple", contract })).id;
  bob = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Bob", birthName: "Fictif", contract })).id;
  cyd = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Cyd", birthName: "Essai", contract })).id;
});
afterAll(async () => { await pool.end(); });

describe("Fin de mois : valider d'un coup ce qui colle (R-17)", () => {
  const DAY = "2026-11-24";
  it("valide seulement les journées pointées à un quart d'heure près", async () => {
    for (const id of [ana, bob, cyd]) await createShift(A.ctx, { establishmentId: est, employeeId: id, date: DAY, startTime: "11:00", endTime: "15:00", breakMinutes: 0 });
    const k = as("cuisine");
    // Ana : 10 h 55 → 15 h 10, colle. Bob : 11 h 40 → 15 h 00, ne colle pas. Cyd : pas pointé.
    await punch(k, { establishmentId: est, employeeId: ana, kind: "in" }, at(DAY, "10:55"), undefined, null, { signature: PNG });
    await punch(k, { establishmentId: est, employeeId: ana, kind: "out" }, at(DAY, "15:10"), undefined, null, { signature: PNG });
    await punch(k, { establishmentId: est, employeeId: bob, kind: "in" }, at(DAY, "11:40"), undefined, null, { signature: PNG });
    await punch(k, { establishmentId: est, employeeId: bob, kind: "out" }, at(DAY, "15:00"), undefined, null, { signature: PNG });
    const now = at("2026-11-26", "10:00");
    const items = await matchingShifts(A.ctx, est, "2026-11-23", "2026-11-29", now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ actualStart: "10:55", actualEnd: "15:10" });
    await expect(validateMatching(as("staff"), est, "2026-11-23", "2026-11-29", now)).rejects.toThrow(PermissionDeniedError);
    await expect(validateMatching(B.ctx, est, "2026-11-23", "2026-11-29", now)).rejects.toThrow();
    const r = await validateMatching(A.ctx, est, "2026-11-23", "2026-11-29", now);
    expect(r).toEqual({ validated: 1, errors: [] });
    const rows = await db.select().from(schema.shifts).where(and(eq(schema.shifts.establishmentId, est), eq(schema.shifts.date, DAY)));
    expect(rows.find((s) => s.employeeId === ana)).toMatchObject({ actualStart: "10:55", actualEnd: "15:10" });
    expect(rows.find((s) => s.employeeId === ana)!.validatedAt).not.toBeNull();
    expect(rows.filter((s) => s.employeeId !== ana).every((s) => s.validatedAt === null)).toBe(true);
    expect(await matchingShifts(A.ctx, est, "2026-11-23", "2026-11-29", now)).toHaveLength(0);
  });
});

describe("Oubli de pointage signalé (R-18)", () => {
  const DAY = "2026-12-01"; // mardi
  it("rappel une seule fois, semaine publiée seulement, rien pour qui a pointé", async () => {
    await createShift(A.ctx, { establishmentId: est, employeeId: ana, date: DAY, startTime: "11:00", endTime: "15:00", breakMinutes: 0 });
    await createShift(A.ctx, { establishmentId: est, employeeId: bob, date: DAY, startTime: "11:00", endTime: "15:00", breakMinutes: 0 });
    await punch(as("cuisine"), { establishmentId: est, employeeId: bob, kind: "in" }, at(DAY, "10:58"), undefined, null, { signature: PNG });
    // Semaine pas publiée : personne n'est prévenu.
    expect(await runMissedClockAlerts(at(DAY, "11:20"))).toEqual({ sent: 0, establishments: 0 });
    await db.insert(schema.planningWeeks).values({ organizationId: A.ctx.organizationId, establishmentId: est, weekStart: "2026-11-30", publishedAt: at(DAY, "08:00") });
    // Trop tôt (11 h 10) : rien.
    expect((await runMissedClockAlerts(at(DAY, "11:10"))).sent).toBe(0);
    expect(await runMissedClockAlerts(at(DAY, "11:20"))).toEqual({ sent: 1, establishments: 1 });
    expect((await runMissedClockAlerts(at(DAY, "11:40"))).sent).toBe(0);
    const notes = await db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.ctx.organizationId), eq(schema.notifications.kind, "oubli_pointage")));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toContain("Ana EXEMPLE");
    const [s] = await db.select().from(schema.shifts).where(and(eq(schema.shifts.employeeId, ana), eq(schema.shifts.date, DAY)));
    expect(s!.missedClockAlertAt).not.toBeNull();
  });
});
