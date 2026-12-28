/** Appli HACCP, tour 173 : l'écart d'une sonde dit combien de temps la panne a duré et jusqu'où la température est allée. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closeCorrectiveAction, listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { cancelReading, recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { dureesDesEcarts, pannesDeSonde } from "@/lib/services/haccp/haccp-pannes-sonde";
import { createSensor, ingestSensorReading } from "@/lib/services/haccp/haccp-sensors";
import { fmtDateTime } from "@/lib/format/date-heure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, jeton: string;
const maintenant = Date.now();
const ilYA = (minutes: number) => new Date(maintenant - minutes * 60_000);
const mesure = (minutes: number, temperature: number) =>
  ingestSensorReading(jeton, { temperature, measuredAt: ilYA(minutes).toISOString() }, ilYA(minutes));
const ecarts = async () => (await listCorrectiveActions(A.ctx, [est], { status: "toutes" })).map((r) => r.action);
const texte = async (ctx = A.ctx) => [...(await dureesDesEcarts(ctx, await ecarts())).values()];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pannes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Pannes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const { id } = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
    readingsPerDay: 1,
  });
  jeton = (await createSensor(A.ctx, { equipmentId: id, name: "Sonde frigo" })).token;
});
afterAll(async () => {
  await pool.end();
});

it("panne en cours, puis finie, puis reprise : durée, retour et température la plus haute", async () => {
  await mesure(600, 3);
  await mesure(590, 7);
  expect(await texte()).toEqual([
    `Hors plage le ${fmtDateTime(ilYA(590))}, pas encore d'autre mesure. Au plus chaud : 7 °C.`,
  ]);
  await mesure(530, 12.4);
  await mesure(500, 9);
  expect(await texte()).toEqual([
    `Toujours hors plage : du ${fmtDateTime(ilYA(590))} à la dernière mesure, le ${fmtDateTime(ilYA(500))}, soit 1 h 30. Au plus chaud : 12,4 °C.`,
  ]);
  await mesure(470, 3.5);
  const finie = `Hors plage du ${fmtDateTime(ilYA(590))} au ${fmtDateTime(ilYA(470))}, soit 2 h 00. Au plus chaud : 12,4 °C.`;
  expect(await texte()).toEqual([finie]);
  await mesure(440, 5);
  await mesure(430, 3);
  expect(await texte()).toEqual([
    `2 fois hors plage du ${fmtDateTime(ilYA(590))} au ${fmtDateTime(ilYA(430))}, 2 h 10 en tout. Au plus chaud : 12,4 °C.`,
  ]);
});

it("après la clôture, une autre panne a son propre texte ; un silence de la sonde est dit", async () => {
  const [premier] = await ecarts();
  await closeCorrectiveAction(A.ctx, premier!.id, "Porte refermée, produits contrôlés et gardés au froid.");
  await mesure(300, -2);
  await mesure(60, 2);
  const textes = await pannesDeSonde(A.ctx, await ecarts());
  expect(textes.size).toBe(2);
  const autre = (await ecarts()).find((e) => e.id !== premier!.id)!;
  expect(textes.get(autre.id)).toBe(
    `Hors plage du ${fmtDateTime(ilYA(300))} au ${fmtDateTime(ilYA(60))}, soit 4 h 00. Au plus froid : −2 °C. La sonde n'a rien envoyé pendant une partie de ce temps.`,
  );
  expect(textes.get(premier!.id)).toContain("2 fois hors plage");
});

it("relevé à la main : dernier relevé bon d'avant, puis le retour dans la plage ; annulé, il n'y a plus de texte", async () => {
  const cave = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Cave",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    })
  ).id;
  const releve = (temperature: string, correctiveAction?: string) =>
    recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: cave, temperature, correctiveAction }],
    });
  const dire = async () => {
    const e = (await ecarts()).find((x) => x.source === "releve_hors_plage")!;
    return (await dureesDesEcarts(A.ctx, [e])).get(e.id);
  };
  await releve("9", "Produits déplacés dans la chambre froide");
  expect(await dire()).toBe("Aucun relevé dans la plage avant celui-ci. Pas encore de relevé revenu dans la plage.");
  await db.insert(schema.temperatureReadings).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    equipmentId: cave,
    readAt: ilYA(960),
    temperature: "3.0",
    tempMin: "0",
    tempMax: "4",
    conform: true,
    recordedBy: A.userId,
  });
  expect(await dire()).toMatch(/^Dernier relevé dans la plage : 3 °C le .+, 16 h 0\d plus tôt\. Pas encore/);
  await releve("3.5");
  expect(await dire()).toMatch(/plus tôt\. Revenu à 3,5 °C le [^.]+\.$/);
  const [mauvais] = await db
    .select()
    .from(schema.temperatureReadings)
    .where(and(eq(schema.temperatureReadings.equipmentId, cave), eq(schema.temperatureReadings.conform, false)));
  await cancelReading(A.ctx, mauvais!.id, "Faute de frappe");
  expect(await dire()).toBeUndefined();
});

it("rien pour une autre organisation", async () => {
  expect(await texte(B.ctx)).toEqual([]);
});
