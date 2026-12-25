import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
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
  it("C01-088 : un équipement retiré ou un mot trop court ne fait plus perdre toute la tournée", async () => {
    const add = async (name: string) =>
      (
        await saveEquipment(A.ctx, null, {
          establishmentId: est,
          name,
          kind: "refrigerateur",
          tempMin: "0",
          tempMax: "4",
        })
      ).id;
    const [bar, cave, vieux] = [await add("Bar"), await add("Cave"), await add("Vieux")];
    const retire = (id: string, at: string) =>
      db
        .update(schema.equipment)
        .set({ archivedAt: new Date(at) })
        .where(eq(schema.equipment.id, id));
    // Bar : retiré après le relevé, il compte. Vieux : retiré la veille, l'écran de la tablette était ancien.
    await retire(bar, "2026-12-01T10:00:00Z");
    await retire(vieux, "2026-11-30T10:00:00Z");
    const refs = { bar: randomUUID(), cave: randomUUID(), vieux: randomUUID() };
    const batch = {
      establishmentId: est,
      entries: [
        { equipmentId: bar, temperature: "3", clientRef: refs.bar },
        { equipmentId: cave, temperature: "12", correctiveAction: "ok", clientRef: refs.cave },
        { equipmentId: vieux, temperature: "3", clientRef: refs.vieux },
      ],
      offline: { readAt: "2026-12-01T08:00:00.000Z" },
    };
    const r = await recordTemperatures(A.ctx, batch, db, now);
    expect(r).toMatchObject({ count: 2, nonConform: 1, refused: [{ clientRef: refs.vieux }] });
    const [hot] = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.clientRef, refs.cave));
    expect(hot!.correctiveAction).toBe("« ok » : à préciser (saisi sans réseau)");
    const [gap] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.sourceId, hot!.id));
    expect(gap!.closedAt).toBeNull();
    // En ligne, la personne est là : on lui demande toujours ce qui a été fait.
    await expect(
      recordTemperatures(A.ctx, { ...batch, entries: [batch.entries[1]!], offline: undefined }, db, now),
    ).resolves.toMatchObject({ count: 0 });
    await expect(
      recordTemperatures(
        A.ctx,
        { establishmentId: est, entries: [{ equipmentId: cave, temperature: "12", correctiveAction: "ok" }] },
        db,
        now,
      ),
    ).rejects.toThrow(/Cave/);
  });
});
