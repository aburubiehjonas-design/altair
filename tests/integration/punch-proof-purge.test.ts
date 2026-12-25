import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { purgeExpiredPunchProofs } from "@/lib/services/team/clock-preuves";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit ChatGPT PEO-04 (v0.563) : photos et signatures de pointage effacées après 31 jours, quelle que soit la voie.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Preuves");
  const co = (await createCompany(A.ctx, { legalName: "Preuves SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Preuves" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12.50",
      },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const event = async (day: string) =>
  (
    await db
      .insert(schema.clockEvents)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: emp,
        kind: "in",
        at: new Date(`${day}T10:00:00+01:00`),
        day,
        source: "manuel",
        status: "ok",
        createdBy: A.ctx.userId,
      })
      .returning({ id: schema.clockEvents.id })
  )[0]!.id;

describe("purge des preuves de pointage", () => {
  it("efface ce qui a plus de 31 jours, garde le reste", async () => {
    const now = new Date("2026-12-18T03:00:00Z");
    const old = await event("2026-11-10");
    const recent = await event("2026-12-10");
    const bytes = Buffer.from([1, 2, 3]);
    for (const [id, createdAt] of [
      [old, new Date("2026-11-10T09:00:00Z")],
      [recent, new Date("2026-12-10T09:00:00Z")],
    ] as const) {
      await db
        .insert(schema.clockEventPhotos)
        .values({ eventId: id, organizationId: A.org.id, mime: "image/jpeg", data: bytes, createdAt });
      await db
        .insert(schema.clockEventSignatures)
        .values({ eventId: id, organizationId: A.org.id, mime: "image/png", data: bytes, createdAt });
    }
    expect(await purgeExpiredPunchProofs(now)).toBe(2);
    expect((await db.select().from(schema.clockEventPhotos)).map((p) => p.eventId)).toEqual([recent]);
    expect((await db.select().from(schema.clockEventSignatures)).map((p) => p.eventId)).toEqual([recent]);
    expect(await purgeExpiredPunchProofs(now)).toBe(0);
  });
});
