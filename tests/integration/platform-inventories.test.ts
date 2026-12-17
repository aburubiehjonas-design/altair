import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { getPlatformInventory, listAllInventories } from "@/lib/services/platform/platform-inventories";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let H: Awaited<ReturnType<typeof makeTenant>>;
let P: Awaited<ReturnType<typeof makeTenant>>;
let invP: string;
let invH: string;

async function inventory(t: typeof A, estName: string, status: "draft" | "validated") {
  const co = await createCompany(t.ctx, { legalName: `${estName} SAS` });
  const est = (await createEstablishment(t.ctx, { companyId: co.id, name: estName })).id;
  const [item] = await db
    .insert(schema.purchaseItems)
    .values({ organizationId: t.org.id, name: "Tomates", unit: "kg", category: "food" })
    .returning();
  const [inv] = await db
    .insert(schema.inventories)
    .values({
      organizationId: t.org.id,
      establishmentId: est,
      countDate: "2026-11-30",
      label: "Fin de mois",
      status: "draft",
      createdBy: t.userId,
    })
    .returning();
  await db.insert(schema.inventoryLines).values({
    organizationId: t.org.id,
    inventoryId: inv!.id,
    itemId: item!.id,
    quantity: "7",
    unitCost: "3.5",
    value: "24.5000",
  });
  if (status === "validated")
    await db
      .update(schema.inventories)
      .set({ status, totalValue: "24.5000", validatedBy: t.userId, validatedAt: new Date() })
      .where(eq(schema.inventories.id, inv!.id));
  return inv!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  H = await makeTenant("Brasserie");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, H.org.id));
  P = await makeTenant("Bistrot");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["achats"] })
    .where(eq(schema.organizations.id, P.org.id));
  invP = await inventory(P, "Bistrot Bastille", "validated");
  invH = await inventory(H, "Brasserie Nord", "draft");
});
afterAll(async () => {
  await pool.end();
});

describe("inventaires de tous les comptes (Admin ALTAIR)", () => {
  it("l'administrateur voit les inventaires de tous les clients, avec l'établissement et la valeur", async () => {
    const rows = await listAllInventories(A.userId);
    expect(rows.map((r) => [r.organizationName, r.establishmentName, r.status, r.lines]).sort()).toEqual([
      ["Bistrot", "Bistrot Bastille", "validated", 1],
      ["Brasserie", "Brasserie Nord", "draft", 1],
    ]);
    expect(rows.find((r) => r.id === invP)?.totalValue).toBe("24.5000");
    expect((await listAllInventories(A.userId, { status: "draft" })).map((r) => r.id)).toEqual([invH]);
    const d = await getPlatformInventory(A.userId, invP);
    expect(d?.items).toEqual([
      {
        name: "Tomates",
        unit: "kg",
        category: "food",
        family: null,
        quantity: "7.0000",
        unitCost: "3.500000",
        value: "24.5000",
      },
    ]);
  });

  it("pôle Achats : seulement les clients Achats ; autres pôles et comptes ordinaires refusés", async () => {
    await db.update(schema.users).set({ platformPurchasing: true }).where(eq(schema.users.id, P.userId));
    expect((await listAllInventories(P.userId)).map((r) => r.id)).toEqual([invP]);
    expect(await getPlatformInventory(P.userId, invH)).toBeNull();
    await db
      .update(schema.users)
      .set({ platformPurchasing: false, platformHaccp: true })
      .where(eq(schema.users.id, P.userId));
    await expect(listAllInventories(P.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(listAllInventories(H.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("un client supprimé disparaît", async () => {
    await db.update(schema.organizations).set({ deletedAt: new Date() }).where(eq(schema.organizations.id, H.org.id));
    expect((await listAllInventories(A.userId)).map((r) => r.id)).toEqual([invP]);
    expect(await getPlatformInventory(A.userId, invH)).toBeNull();
  });
});
