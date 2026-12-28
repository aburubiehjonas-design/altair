/** Appli HACCP, tour 171 : une nuit de panne suivie par une sonde s'annonce comme un écart, pas comme 144 non-conformités. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { haccpGroupBoard } from "@/lib/services/haccp/haccp-group";
import { haccpHistoryPage } from "@/lib/services/haccp/haccp-history";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createSensor, ingestSensorReading } from "@/lib/services/haccp/haccp-sensors";
import { readingCounts, recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, jeton: string;
const maintenant = new Date();
const mesure = (minutes: number, temperature: number) => {
  const quand = new Date(maintenant.getTime() - minutes * 60_000);
  return ingestSensorReading(jeton, { temperature, measuredAt: quand.toISOString() }, quand);
};
const total = async () => (await haccpDashboard(A.ctx, [est]))[0]!.nonConform.temperatures;
const groupe = async () => (await haccpGroupBoard(A.ctx)).find((g) => g.establishmentId === est)!.nonConform7d;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Écarts de sonde");
  const co = await createCompany(A.ctx, { legalName: "Sonde SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    })
  ).id;
  jeton = (await createSensor(A.ctx, { equipmentId: frigo, name: "Sonde frigo", keepEveryMinutes: 15 })).token;
});
afterAll(async () => {
  await pool.end();
});

it("une panne compte pour un écart, une seconde panne pour deux, un relevé à la main toujours", async () => {
  for (const m of [120, 115, 110, 105, 100]) await mesure(m, 9);
  expect([await total(), await groupe()]).toEqual([1, 1]);
  await mesure(90, 3);
  for (const m of [60, 55, 50]) await mesure(m, 8);
  expect([await total(), await groupe()]).toEqual([2, 2]);
  for (let i = 0; i < 2; i++)
    await recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Produits déplacés dans la chambre froide" }],
    });
  expect([await total(), await groupe()]).toEqual([4, 4]);
});

it("le registre garde toutes les mesures et dit combien d'écarts elles font", async () => {
  const today = todayParis();
  const periode = { from: addDaysIso(today, -2), to: today };
  expect(await readingCounts(A.ctx, [est], periode)).toMatchObject({ nonConform: 10, ecarts: 4 });
  expect(await readingCounts(A.ctx, [est], periode, { nonConformOnly: true })).toMatchObject({ total: 10, ecarts: 4 });
  const h = await haccpHistoryPage(A.ctx, [est], "temperatures", periode, { size: 50 });
  expect(h).toMatchObject({ nonConform: 10, ecarts: 4 });
});
