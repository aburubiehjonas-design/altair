/** C01-078 et C01-080 : un écart de sonde oublié ne rend pas la sonde muette à la panne suivante. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { createSensor, ingestSensorReading } from "@/lib/services/haccp/haccp-sensors";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let token: string;
const T0 = new Date("2026-12-10T08:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const send = (temperature: string, hours: number) => ingestSensorReading(token, { temperature }, at(hours));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sonde oubliée");
  const co = await createCompany(A.ctx, { legalName: "Sonde SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie sonde" })).id;
  const e = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Chambre froide",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  } as Parameters<typeof saveEquipment>[2]);
  token = (await createSensor(A.ctx, { equipmentId: e.id, name: "Sonde fictive" })).token;
});
afterAll(async () => {
  await pool.end();
});

it("dégivrage : même écart ; nouvelle panne deux jours après : nouvel écart et nouvelle alerte", async () => {
  await send("3", 0);
  const first = (await send("6", 1)).correctiveActionId;
  await send("3", 2);
  expect((await send("6", 3)).correctiveActionId).toBe(first);

  // La même panne qui dure ne rouvre rien : ce sont les relances de l'écart qui prennent le relais.
  expect((await send("7", 20)).correctiveActionId).toBe(first);

  await send("3", 21);
  const second = (await send("15", 50)).correctiveActionId;
  expect(second).not.toBe(first);
  await send("3", 51);
  // Le dernier écart compte, pas le plus ancien : pas de troisième écart une heure plus tard.
  expect((await send("9", 52)).correctiveActionId).toBe(second);

  const alerts = await db
    .select({ title: schema.notifications.title })
    .from(schema.notifications)
    .where(eq(schema.notifications.kind, "temperature_hors_plage"));
  expect(new Set(alerts.map((a) => a.title))).toEqual(
    new Set([
      "Chambre froide : 6 °C hors plage",
      // « Revenu » dit entre-temps, puis 17 heures hors plage : une seconde alerte, pas un nouvel écart (C16-106, C16-363).
      "Chambre froide : de nouveau hors plage depuis plus d'une heure (7 °C)",
      "Chambre froide : 15 °C hors plage",
    ]),
  );
});

it("C01-080 : l'écart ne se clôt pas sur une bonne mesure passagère si la dernière est encore hors plage", async () => {
  await send("3", 53);
  const id = (await send("12", 54)).correctiveActionId!;
  await expect(closeCorrectiveAction(A.ctx, id, "Joint de porte remplacé")).rejects.toThrow(/revenu dans la plage/);
  await send("3", 55);
  await expect(closeCorrectiveAction(A.ctx, id, "Joint de porte remplacé")).resolves.toEqual({ closed: true });
});

it("C01-168 : la même mesure datée renvoyée après une coupure n'entre qu'une fois au registre", async () => {
  const measuredAt = at(200).toISOString();
  const again = () => ingestSensorReading(token, { temperature: "12", measuredAt }, at(200.1));
  const first = await again();
  expect(first.stored).toBe(true);
  expect(await again()).toMatchObject({ stored: false, conform: false, readingId: first.readingId });
});

it("C01-222 : après une coupure, les mesures gardées entrent au registre même si la mesure actuelle est arrivée avant", async () => {
  const now = at(310);
  const late = (temperature: string, hours: number) =>
    ingestSensorReading(token, { temperature, measuredAt: at(hours).toISOString() }, now);
  await ingestSensorReading(token, { temperature: "3" }, now);
  expect((await late("3", 306)).stored).toBe(true);
  expect((await late("3", 307)).stored).toBe(true);
  // L'intervalle choisi vaut aussi pour elles : une minute plus tard, rien de plus.
  expect((await late("3", 307 + 1 / 60)).stored).toBe(false);
  // C01-223 : une sortie de plage pendant la coupure prévient avec son heure, sans faire croire à une panne en cours.
  await late("11", 308);
  const titles = (
    await db
      .select({ title: schema.notifications.title })
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "temperature_hors_plage"))
  ).map((n) => n.title);
  expect(titles.filter((t) => t.startsWith("Chambre froide : 11 °C hors plage "))).toHaveLength(1);
});
