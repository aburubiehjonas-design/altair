/** Appli HACCP, tour 169 : une non-conformité réglée n'alerte plus ; une panne suivie par une sonde compte pour un écart. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAlerts } from "@/lib/services/core/alerts";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { nonConformesATraiter } from "@/lib/services/haccp/haccp-a-traiter";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { cancelReading, recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { createSensor, ingestSensorReading } from "@/lib/services/haccp/haccp-sensors";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, chambre: string;
const CA = schema.haccpCorrectiveActions;
const alerte = async () =>
  (await listAlerts(A.ctx, [est], todayParis())).find((a) => a.title.includes("non-conformité"))?.title ?? null;
const horsPlage = () =>
  recordTemperatures(A.ctx, {
    establishmentId: est,
    entries: [{ equipmentId: frigo, temperature: "9", correctiveAction: "Produits déplacés dans la chambre froide" }],
  });
/** Le vrai geste : un relevé revenu dans la plage, puis la clôture. */
const clore = async (id: string) => {
  await recordTemperatures(A.ctx, {
    establishmentId: est,
    entries: [{ equipmentId: frigo, temperature: "3" }],
  });
  await closeCorrectiveAction(A.ctx, id, "Porte refermée, produits contrôlés et gardés au froid.");
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("À traiter");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Traiter SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const appareil = async (name: string) =>
    (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name,
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
        readingsPerDay: 1,
      })
    ).id;
  frigo = await appareil("Frigo");
  chambre = await appareil("Chambre froide");
});
afterAll(async () => {
  await pool.end();
});

describe("non-conformités encore à traiter", () => {
  it("un écart clos n'alerte plus, le total des 7 jours ne change pas", async () => {
    expect(await alerte()).toBeNull();
    await horsPlage();
    expect(await alerte()).toBe("Brasserie : 1 non-conformité HACCP à traiter");
    const [ecart] = await db.select().from(CA).where(eq(CA.establishmentId, est));
    await clore(ecart!.id);
    expect(await alerte()).toBeNull();
    expect((await haccpDashboard(A.ctx, [est]))[0]!.nonConform7d).toBe(1);
    // Un nouveau relevé hors plage alerte de nouveau ; annulé, il se tait.
    await horsPlage();
    expect((await nonConformesATraiter(A.ctx, est)).temperatures).toBe(1);
    const lus = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.equipmentId, frigo));
    for (const r of lus.filter((x) => !x.conform && x.id !== ecart!.sourceId))
      await cancelReading(A.ctx, r.id, "Faute de frappe");
    expect(await alerte()).toBeNull();
  });

  it("une sonde hors plage toute la nuit : un écart, pas une non-conformité par mesure", async () => {
    const { token } = await createSensor(A.ctx, { equipmentId: chambre, name: "Sonde chambre" });
    for (const min of [40, 30, 20, 10])
      await ingestSensorReading(token, {
        temperature: "9",
        measuredAt: new Date(Date.now() - min * 60_000).toISOString(),
      });
    expect((await haccpDashboard(A.ctx, [est]))[0]!.nonConform7d).toBe(2); // le relevé du premier essai et cette panne (tour 171)
    expect(await alerte()).toBe("Brasserie : 1 non-conformité HACCP à traiter");
  });

  it("réservé au restaurant", async () => {
    await expect(nonConformesATraiter(B.ctx, est)).rejects.toThrow();
  });
});
