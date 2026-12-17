import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordTemperatures, saveEquipment } from "@/lib/services/haccp/haccp";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string;
const now = new Date("2026-12-01T12:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("HorsLigne");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Hors Ligne SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("relevés saisis hors ligne", () => {
  it("garde l'heure de l'appareil, marque « hors ligne », n'enregistre jamais deux fois", async () => {
    const ref = randomUUID();
    const batch = {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "3,2", clientRef: ref }],
      offline: { readAt: "2026-12-01T06:30:00.000Z" },
    };
    expect(await recordTemperatures(A.ctx, batch, db, now)).toMatchObject({ count: 1 });
    expect(await recordTemperatures(A.ctx, batch, db, now)).toMatchObject({ count: 0, duplicates: 1 });
    const rows = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.clientRef, ref));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.enteredOffline).toBe(true);
    expect(rows[0]!.readAt.toISOString()).toBe("2026-12-01T06:30:00.000Z");
  });
  it("refuse une heure future ou trop ancienne, et un relevé hors ligne sans identifiant", async () => {
    const e = (readAt: string, clientRef: string | null = randomUUID()) =>
      recordTemperatures(
        A.ctx,
        { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "2", clientRef }], offline: { readAt } },
        db,
        now,
      );
    await expect(e("2026-12-01T13:00:00.000Z")).rejects.toThrow(/futur/);
    await expect(e("2026-11-27T12:00:00.000Z")).rejects.toThrow(/trop ancien/);
    await expect(e("2026-12-01T10:00:00.000Z", null)).rejects.toThrow(/invalide/);
  });
  it("la saisie normale reste à l'heure du serveur, et un autre restaurant ne peut pas envoyer", async () => {
    const r = await recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "1" }],
    });
    expect(r.count).toBe(1);
    await expect(
      recordTemperatures(
        B.ctx,
        {
          establishmentId: est,
          entries: [{ equipmentId: frigo, temperature: "1", clientRef: randomUUID() }],
          offline: { readAt: now.toISOString() },
        },
        db,
        now,
      ),
    ).rejects.toThrow();
  });
});
