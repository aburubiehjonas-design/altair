/** C01-224 et C01-225 : une sonde n'est dite muette que si l'on attend vraiment ses mesures. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { createSensor, listSensors, setSensorArchived } from "@/lib/services/haccp/haccp-sensors";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, sonde: string;
const HOUR = 3_600_000;
const T = schema.temperatureSensors;
const fiche = (tempTracked: boolean) => ({
  establishmentId: est,
  name: "Frigo bar",
  kind: "refrigerateur" as const,
  tempTracked,
  tempMin: "0",
  tempMax: "4",
});
const ecarts = async () =>
  (
    await db
      .select({ id: schema.haccpCorrectiveActions.id })
      .from(schema.haccpCorrectiveActions)
      .where(
        and(
          eq(schema.haccpCorrectiveActions.source, "sonde_muette"),
          eq(schema.haccpCorrectiveActions.sourceId, sonde),
        ),
      )
  ).length;
const etat = async (at: Date) => (await listSensors(A.ctx, est, at))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sonde réactivée");
  const co = await createCompany(A.ctx, { legalName: "Sonde SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie sonde" })).id;
  frigo = (await saveEquipment(A.ctx, null, fiche(true))).id;
  sonde = (await createSensor(A.ctx, { equipmentId: frigo, name: "Sonde fictive" })).sensor.id;
  const old = new Date(Date.now() - 30 * 24 * HOUR);
  await db.update(T).set({ createdAt: old, lastSeenAt: old });
});
afterAll(async () => {
  await pool.end();
});

it("suivi du frigo coupé : la page dit que les mesures sont refusées, aucun écart « muette »", async () => {
  expect((await etat(new Date())).silent).toBe(true);
  await saveEquipment(A.ctx, frigo, fiche(false));
  expect(await etat(new Date())).toMatchObject({ refused: true, silent: false });
  await runHaccpAutomation(new Date());
  expect(await ecarts()).toBe(0);
});

it("suivi remis, frigo ou sonde réactivés : le délai repart, puis la sonde est bien signalée", async () => {
  const back = [
    () => saveEquipment(A.ctx, frigo, fiche(true)),
    async () => {
      await setEquipmentArchived(A.ctx, frigo, true);
      await setEquipmentArchived(A.ctx, frigo, false);
    },
    async () => {
      await setSensorArchived(A.ctx, sonde, true);
      await setSensorArchived(A.ctx, sonde, false);
    },
  ];
  for (const again of back) {
    await again();
    expect(await etat(new Date())).toMatchObject({ refused: false, silent: false });
    await runHaccpAutomation(new Date());
    expect(await ecarts()).toBe(0);
  }
  const later = new Date(Date.now() + 3 * HOUR);
  expect((await etat(later)).silent).toBe(true);
  await runHaccpAutomation(later);
  expect(await ecarts()).toBe(1);
});
