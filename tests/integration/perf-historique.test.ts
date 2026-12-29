/**
 * Audit performance du 19/12/2026, lot 1 « Historique sans lenteur » : les lectures bornées doivent rendre exactement
 * le même résultat qu'une lecture de tout l'historique (PERF-01 derniers prix reçus, PERF-03 jour ouvert).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, recent: string, old: string, never: string;
let n = 0;

/** Commande reçue directement en base (brouillon puis reçue), datée de `day`, une ligne au prix `price`. */
async function received(item: string, day: string, price: string) {
  const [o] = await db
    .insert(schema.purchaseOrders)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      supplierId: sup,
      number: `PERF-${++n}`,
      expectedDate: day,
      status: "draft",
      createdBy: A.ctx.userId,
    })
    .returning();
  await db.insert(schema.purchaseOrderLines).values({
    organizationId: A.ctx.organizationId,
    orderId: o!.id,
    position: 1,
    itemId: item,
    quantity: "2",
    unitPriceHt: price,
    lineHt: price,
    receivedQuantity: "2",
    receivedUnitPriceHt: price,
  });
  // Lignes figées une fois la commande reçue (déclencheur) : la commande passe « reçue » après.
  await db
    .update(schema.purchaseOrders)
    .set({ status: "received", receivedDate: day })
    .where(eq(schema.purchaseOrders.id, o!.id));
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Perf");
  const co = await createCompany(A.ctx, { legalName: "Perf SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Perf Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  const mk = async (name: string) => (await createProduct(A.ctx, { name, unit: "kg", category: "food" })).id;
  recent = await mk("Beurre");
  old = await mk("Safran");
  never = await mk("Truffe");
  await received(recent, "2024-01-10", "5.000000");
  await received(recent, "2026-11-30", "6.000000");
  // Seulement il y a deux ans : hors de la fenêtre de 120 jours, doit quand même être trouvé.
  await received(old, "2024-06-01", "40.000000");
  await received(old, "2024-12-01", "42.000000");
});
afterAll(async () => {
  await pool.end();
});

describe("PERF-01 derniers prix reçus en deux temps", () => {
  it("prix récent, prix ancien hors fenêtre, article jamais reçu : liste fournie ou tous les articles", async () => {
    for (const ids of [[recent, old, never], undefined]) {
      const p = await lastPricesUnchecked(A.ctx, [est], "2026-12-19", ids);
      expect(p.get(recent)).toMatchObject({ price: "6.000000", date: "2026-11-30", source: "reception" });
      expect(p.get(old)).toMatchObject({ price: "42.000000", date: "2024-12-01", source: "reception" });
      expect(p.get(never)).toBeUndefined();
    }
  });

  it("à une date passée, la fenêtre suit la date demandée", async () => {
    const p = await lastPricesUnchecked(A.ctx, [est], "2024-07-01", [recent, old]);
    expect(p.get(recent)).toMatchObject({ price: "5.000000", date: "2024-01-10" });
    expect(p.get(old)).toMatchObject({ price: "40.000000", date: "2024-06-01" });
  });
});

describe("PERF-03 jour ouvert d'après le planning", () => {
  it("créneau loin dans le passé ignoré, créneau du jour ou voisin pris en compte", async () => {
    const [emp] = await db
      .insert(schema.employees)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        team: "cuisine",
        registryNumber: 1,
        firstName: "Léa",
        birthName: "Martin",
        lastName: "Martin",
      })
      .returning();
    const shift = (date: string) =>
      db.insert(schema.shifts).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: emp!.id,
        date,
        startTime: "09:00",
        endTime: "15:00",
        team: "cuisine",
        createdBy: A.ctx.userId,
      });
    await shift("2025-01-06");
    // Aucun créneau à ±7 jours : tous les jours sont ouverts, même si l'établissement a un planning ailleurs.
    expect(await openOnDay(db, est, "2026-12-16")).toBe(true);
    await shift("2026-12-14");
    expect(await openOnDay(db, est, "2026-12-14")).toBe(true);
    expect(await openOnDay(db, est, "2026-12-16")).toBe(false);
  });
});
