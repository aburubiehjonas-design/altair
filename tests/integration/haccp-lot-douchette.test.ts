import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recalledLotNotice, startSupplierRecall } from "@/lib/services/haccp/haccp-alerts";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { addExpiryLot, receptionExpirySchema } from "@/lib/services/haccp/stock-expiry";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli HACCP, tour 148 : la douchette écrit tout le code du carton dans « N° de lot » ou dans la recherche.
const CARTON = "01130176204220001727011510L4502B";
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot douchette");
  const co = await createCompany(A.ctx, { legalName: "Lots SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("le lot seul est enregistré, et se retrouve en tapant le lot ou en scannant le carton", async () => {
  await recordTrace(
    A.ctx,
    { establishmentId: est, productLabel: "Crème", usage: "reception", lotNumber: CARTON },
    null,
  );
  for (const q of ["L4502B", CARTON]) {
    const r = await searchLot(A.ctx, [est], q);
    expect(r.query).toBe("L4502B");
    expect(r.labels).toHaveLength(1);
  }
});

it("un carton d'un lot rappelé prévient aussi quand tout son code a été scanné (tour 149)", async () => {
  await startSupplierRecall(A.ctx, { establishmentIds: [est], lot: "L4502B", product: "Crème" } as never);
  for (const lot of ["L4502B", CARTON]) expect(await recalledLotNotice(A.ctx, lot)).toMatch(/lot L4502B rappelé/);
  expect(await recalledLotNotice(A.ctx, "L9999X")).toBeNull();
});

it("dates limites du stock : seul le lot est gardé, à la main comme à la réception d'une commande (C01-382)", async () => {
  expect(receptionExpirySchema.parse({ expiresOn: "2027-01-15", lotNumber: CARTON }).lotNumber).toBe("L4502B");
  expect(receptionExpirySchema.parse({ lotNumber: " " }).lotNumber).toBeNull();
  const [item] = await db
    .insert(schema.purchaseItems)
    .values({
      organizationId: A.ctx.organizationId,
      name: "Crème 35 %",
      unit: "L",
      category: "matiere_premiere",
    } as never)
    .returning();
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const lot = await addExpiryLot(A.ctx, {
    establishmentId: est,
    itemId: item!.id,
    kind: "dlc",
    expiresOn: jour,
    receivedOn: jour,
    quantity: "2",
    lotNumber: CARTON,
  });
  expect(lot.lotNumber).toBe("L4502B");
  expect((await searchLot(A.ctx, [est], CARTON)).lots).toHaveLength(1);
});
