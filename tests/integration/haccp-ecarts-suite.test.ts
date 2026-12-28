import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelLoss, recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { addExpiryLot, closeExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { createSensor } from "@/lib/services/haccp/haccp-sensors";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { startSupplierRecall } from "@/lib/services/haccp/haccp-alerts";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 18 : un écart par panne de sonde, et l'écart « DLC dépassée » suit le lot. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, item: string;
const CA = schema.haccpCorrectiveActions;
const gaps = (sourceId: string) =>
  db
    .select()
    .from(CA)
    .where(and(eq(CA.organizationId, A.ctx.organizationId), eq(CA.sourceId, sourceId)))
    .orderBy(asc(CA.createdAt));
const day = (n: number) => new Date(`2026-12-0${n}T11:00:00Z`);
const lot = async (expiresOn: string) =>
  (
    await addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId: item,
      kind: "dlc",
      expiresOn,
      receivedOn: "2026-11-20",
      quantity: "2",
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suite des écarts");
  const co = await createCompany(A.ctx, { legalName: "Suite SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  item = (
    await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.ctx.organizationId, name: "Crème fictive", unit: "kg", category: "food" })
      .returning()
  )[0]!.id;
});
afterAll(async () => {
  await pool.end();
});

it("C01-173 : une sonde en panne plusieurs jours n'a qu'un écart ; clos sans réparation, un autre s'ouvre", async () => {
  const frigo = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  });
  const { sensor } = await createSensor(A.ctx, { equipmentId: frigo.id, name: "Sonde" });
  await db
    .update(schema.temperatureSensors)
    .set({ lastSeenAt: new Date("2026-12-01T08:00:00Z") })
    .where(eq(schema.temperatureSensors.id, sensor.id));
  expect((await runHaccpAutomation(day(1))).silent).toBe(1);
  expect((await runHaccpAutomation(day(2))).silent).toBe(0);
  expect((await runHaccpAutomation(day(3))).silent).toBe(0);
  await closeCorrectiveAction(A.ctx, (await gaps(sensor.id))[0]!.id, "Pile changée dans la chambre froide");
  expect((await runHaccpAutomation(day(3))).silent).toBe(1);
  expect(await gaps(sensor.id)).toHaveLength(2);
});

it("C01-174 : le lot clos clôt son écart ; par quelqu'un sans le droit HACCP, l'écart attend un responsable", async () => {
  const id = await lot("2026-12-01");
  const other = await lot("2026-12-01");
  await runHaccpAutomation(day(3));
  await closeExpiryLot(A.ctx, id, "retour");
  expect(await gaps(id)).toMatchObject([{ actionTaken: "Lot sorti du stock : Rendu au fournisseur" }]);
  expect((await gaps(id))[0]!.closedAt).not.toBeNull();
  await closeExpiryLot({ ...A.ctx, role: "purchasing" as never }, other, "retour");
  expect((await gaps(other))[0]!.closedAt).toBeNull();
});

it("C01-174 : la perte déclarée clôt l'écart ; annulée, le lot revient avec un nouvel écart", async () => {
  const id = await lot("2026-12-02");
  await runHaccpAutomation(day(4));
  const loss = await recordLoss(A.ctx, {
    establishmentId: est,
    itemId: item,
    lossDate: "2026-12-04",
    quantity: "2",
    unit: "kg",
    reason: "peremption",
  });
  expect((await gaps(id)).map((g) => !!g.closedAt)).toEqual([true]);
  await cancelLoss(A.ctx, loss.id, "Erreur de produit");
  expect((await gaps(id)).map((g) => !!g.closedAt)).toEqual([true, false]);
  expect((await runHaccpAutomation(day(5))).expired).toBe(0);
});

it("C01-177 : pas de lot à date limite sur un produit archivé", async () => {
  const P = schema.purchaseItems;
  await db.update(P).set({ archivedAt: new Date() }).where(eq(P.id, item));
  await expect(lot("2026-12-20")).rejects.toThrow(/archivé/);
  await db.update(P).set({ archivedAt: null }).where(eq(P.id, item));
});

it("C12-145 : le rappel ne dit plus « en stock » un lot déjà écoulé ou jeté", async () => {
  const add = async () =>
    (
      await addExpiryLot(A.ctx, {
        establishmentId: est,
        itemId: item,
        kind: "dlc",
        expiresOn: "2026-12-20",
        receivedOn: "2026-11-20",
        quantity: "2",
        lotNumber: "RAPPEL-145",
      })
    ).id;
  const [consumed] = [await add(), await add()];
  await closeExpiryLot(A.ctx, consumed!, "ecoule");
  const r = await startSupplierRecall(A.ctx, { establishmentIds: [est], product: "Crème", lot: "RAPPEL-145" });
  const [gap] = await db.select().from(CA).where(eq(CA.id, r.opened[0]!.actionId));
  expect(gap!.detail).toContain("1 lot en stock, 1 lot clos");
});
