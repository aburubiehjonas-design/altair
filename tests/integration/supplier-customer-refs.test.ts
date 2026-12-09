import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform";
import { customerRefFor, listCustomerRefs, setCustomerRefs, suppliersWithCustomerRef } from "@/lib/services/supplier-customer-refs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let OTHER: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, sup: string, otherSup: string;

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  R1 = await makeTenant("Groupe exemple");
  OTHER = await makeTenant("Autre groupe");
  const [co] = await db.insert(schema.companies).values({ organizationId: R1.org.id, legalName: "Groupe exemple SAS" }).returning();
  const [a] = await db.insert(schema.establishments).values({ organizationId: R1.org.id, companyId: co!.id, name: "Restaurant A exemple" }).returning();
  estA = a!.id;
  const [b] = await db.insert(schema.establishments).values({ organizationId: R1.org.id, companyId: co!.id, name: "Restaurant B exemple" }).returning();
  estB = b!.id;
  const [s] = await db.insert(schema.suppliers).values({ organizationId: R1.org.id, name: "Grossiste exemple", createdBy: R1.userId }).returning();
  sup = s!.id;
  const [o] = await db.insert(schema.suppliers).values({ organizationId: OTHER.org.id, name: "Grossiste ailleurs", createdBy: OTHER.userId }).returning();
  otherSup = o!.id;
});
afterAll(async () => { await pool.end(); });

describe("numéros client par établissement (v0.296)", () => {
  it("un numéro par établissement, doublon refusé, jamais celui d'un autre établissement", async () => {
    await expect(setCustomerRefs(R1.userId, R1.org.id, [])).rejects.toBeInstanceOf(PlatformAccessError);
    let l = await listCustomerRefs(ADMIN.userId, R1.org.id);
    expect(l.missing).toBe(2);

    await setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estA, supplierId: sup, customerRef: " C-001 " }, { establishmentId: estB, supplierId: sup, customerRef: "" }]);
    expect(await customerRefFor(db, R1.org.id, estA, sup)).toBe("C-001");
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBeNull();
    expect([...await suppliersWithCustomerRef(R1.ctx, estB)]).toEqual([]);
    l = await listCustomerRefs(ADMIN.userId, R1.org.id);
    expect(l.missing).toBe(1);

    await expect(setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: sup, customerRef: "c-001" }])).rejects.toThrow(/déjà celui de/);
    await expect(setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: otherSup, customerRef: "X" }])).rejects.toBeInstanceOf(PlatformActionError);

    // Échange des numéros entre les deux établissements en une fois : accepté.
    await setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: sup, customerRef: "C-002" }]);
    const r = await setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estA, supplierId: sup, customerRef: "C-002" }, { establishmentId: estB, supplierId: sup, customerRef: "C-001" }]);
    expect(r.changed).toBe(2);
    expect(await customerRefFor(db, R1.org.id, estA, sup)).toBe("C-002");
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBe("C-001");
    expect([...await suppliersWithCustomerRef(R1.ctx, estB)]).toEqual([sup]);
  });
});
