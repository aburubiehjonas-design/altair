import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { recordReceptionTemperatures } from "@/lib/services/haccp/reception-haccp";
import { recalledOrderLots, startSupplierRecall } from "@/lib/services/haccp/haccp-alerts";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { haccpHistoryExport } from "@/lib/services/haccp/haccp-history";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { serviceDay } from "@/lib/haccp/service-time";
import { todayParis } from "@/lib/web/scope";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** N° de lot noté à la réception d'une commande, sans date limite ni température (C01-386), et lot rappelé (C01-387). */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, item: string;
const day = todayParis();
/** Midi : la journée HACCP (4 h à 4 h) et la date de réception sont alors le même jour, à toute heure du test. */
const midi = new Date(`${day}T11:00:00Z`);

async function receive(ctx: AccessContext, lotNumber: string, expiresOn: string | null = null) {
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: day })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: day,
    lines: [{ itemId: item, amount: "10", unitPriceHt: "2" }],
  });
  await sendOrder(A.ctx, po);
  const lineId = (await getOrder(A.ctx, po))!.lines[0]!.line.id;
  await receiveOrder(ctx, po, {
    receivedDate: day,
    lines: [{ lineId, receivedQuantity: "10", receivedUnitPriceHt: "2", expiry: { expiresOn, lotNumber } }],
  });
  const control = expiresOn
    ? null
    : await recordReceptionTemperatures(ctx, po, [], midi, undefined, { lots: [{ lineId, lotNumber }] });
  const [line] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.id, lineId));
  return { po, control, note: line!.receptionNote };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot seul");
  B = await makeTenant("Lot voisin");
  const co = await createCompany(A.ctx, { legalName: "Lot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lot Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Fictif" })).id;
  item = (
    await createProduct(A.ctx, {
      name: "Carottes",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "2",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

it("le lot est à la traçabilité et se retrouve, sans faire passer la livraison pour contrôlée (CA01-10)", async () => {
  const r = await receive(A.ctx, "CAR-4512");
  expect(r.control).toBeNull();
  expect(await db.select().from(schema.receptionControls)).toEqual([]);
  const grille = await haccpDailyGrid(A.ctx, est, { days: 1, now: midi });
  expect(JSON.stringify(grille)).toContain('"done":0,"expected":1');
  const { tasks } = await haccpNow(A.ctx, est, midi);
  expect(tasks.some((t) => t.href.startsWith("/haccp/receptions"))).toBe(true);
  expect(r.note).toBeNull();
  const found = await searchLot(A.ctx, [est], "CAR4512");
  expect(found.receptions).toEqual([]);
  expect(found.labels.map((x) => [x.productLabel, x.lotNumber, x.supplierName, x.usage])).toEqual([
    ["Carottes", "CAR-4512", "Primeur Fictif", "reception"],
  ]);
});

it("sans accès au registre HACCP, le lot reste écrit sur la commande", async () => {
  const buyer = {
    ...A.ctx,
    role: "manager",
    permissions: new Set(["purchases.manage", "purchases.view"]),
  } as unknown as AccessContext;
  const r = await receive(buyer, "CAR-9900");
  expect(r.control).toBeNull();
  expect(r.note).toBe("Lot CAR-9900");
});

it("un lot rappelé est dit sur la commande, daté ou non ; pas chez le voisin", async () => {
  await startSupplierRecall(A.ctx, { establishmentIds: [est], product: "Carottes", lot: "RAP-7001" });
  const seul = await receive(A.ctx, "RAP7001");
  const date = await receive(A.ctx, "RAP-7001", `${Number(day.slice(0, 4)) + 1}-06-01`);
  const sain = await receive(A.ctx, "CAR-0001");
  expect(await recalledOrderLots(A.ctx, seul.po)).toEqual(["RAP7001"]);
  expect(await recalledOrderLots(A.ctx, date.po)).toEqual(["RAP-7001"]);
  expect(await recalledOrderLots(A.ctx, sain.po)).toEqual([]);
  expect(await recalledOrderLots(B.ctx, seul.po)).toEqual([]);
});

it("C01-389 : un export filtré dit qu'il est coupé, même s'il rend peu de lignes", async () => {
  const jour = serviceDay(midi);
  const p = { from: jour, to: jour };
  const livraison = {
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    supplierName: "Halles",
    decision: "accepte",
    conform: true,
    receivedAt: midi,
    recordedBy: A.userId,
  };
  await db.insert(schema.receptionControls).values([livraison, livraison]);
  const cut = await haccpHistoryExport(A.ctx, [est], "receptions", p, "introuvable", undefined, 2);
  expect(cut).toEqual({ rows: [], cut: true });
  expect((await haccpHistoryExport(A.ctx, [est], "receptions", p, null)).cut).toBe(false);
});
