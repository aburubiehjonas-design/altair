import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  CustomerRefError,
  customerRefFor,
  listCustomerRefs,
  setCustomerRefs,
  setSupplierCustomerRefs,
  supplierCustomerRefs,
  suppliersWithCustomerRef,
} from "@/lib/services/purchasing/supplier-customer-refs";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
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
  const [co] = await db
    .insert(schema.companies)
    .values({ organizationId: R1.org.id, legalName: "Groupe exemple SAS" })
    .returning();
  const [a] = await db
    .insert(schema.establishments)
    .values({ organizationId: R1.org.id, companyId: co!.id, name: "Restaurant A exemple" })
    .returning();
  estA = a!.id;
  const [b] = await db
    .insert(schema.establishments)
    .values({ organizationId: R1.org.id, companyId: co!.id, name: "Restaurant B exemple" })
    .returning();
  estB = b!.id;
  const [s] = await db
    .insert(schema.suppliers)
    .values({ organizationId: R1.org.id, name: "Grossiste exemple", createdBy: R1.userId })
    .returning();
  sup = s!.id;
  const [o] = await db
    .insert(schema.suppliers)
    .values({ organizationId: OTHER.org.id, name: "Grossiste ailleurs", createdBy: OTHER.userId })
    .returning();
  otherSup = o!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("numéros client par établissement (v0.296)", () => {
  it("un numéro par établissement, doublon refusé, jamais celui d'un autre établissement", async () => {
    await expect(setCustomerRefs(R1.userId, R1.org.id, [])).rejects.toBeInstanceOf(PlatformAccessError);
    let l = await listCustomerRefs(ADMIN.userId, R1.org.id);
    expect(l.missing).toBe(2);

    await setCustomerRefs(ADMIN.userId, R1.org.id, [
      { establishmentId: estA, supplierId: sup, customerRef: " C-001 " },
      { establishmentId: estB, supplierId: sup, customerRef: "" },
    ]);
    expect(await customerRefFor(db, R1.org.id, estA, sup)).toBe("C-001");
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBeNull();
    expect([...(await suppliersWithCustomerRef(R1.ctx, estB))]).toEqual([]);
    l = await listCustomerRefs(ADMIN.userId, R1.org.id);
    expect(l.missing).toBe(1);

    await expect(
      setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: sup, customerRef: "c-001" }]),
    ).rejects.toThrow(/déjà celui de/);
    await expect(
      setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: otherSup, customerRef: "X" }]),
    ).rejects.toBeInstanceOf(PlatformActionError);

    // Échange des numéros entre les deux établissements en une fois : accepté.
    await setCustomerRefs(ADMIN.userId, R1.org.id, [{ establishmentId: estB, supplierId: sup, customerRef: "C-002" }]);
    const r = await setCustomerRefs(ADMIN.userId, R1.org.id, [
      { establishmentId: estA, supplierId: sup, customerRef: "C-002" },
      { establishmentId: estB, supplierId: sup, customerRef: "C-001" },
    ]);
    expect(r.changed).toBe(2);
    expect(await customerRefFor(db, R1.org.id, estA, sup)).toBe("C-002");
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBe("C-001");
    expect([...(await suppliersWithCustomerRef(R1.ctx, estB))]).toEqual([sup]);
  });
});

describe("le restaurant saisit lui-même ses numéros client (v0.336)", () => {
  it("fiche fournisseur : un numéro par établissement, doublon refusé, périmètre et autre compte refusés", async () => {
    await setSupplierCustomerRefs(R1.ctx, sup, [
      { establishmentId: estA, customerRef: "R-10" },
      { establishmentId: estB, customerRef: "R-20" },
    ]);
    expect((await supplierCustomerRefs(R1.ctx, sup)).map((e) => [e.name, e.customerRef])).toEqual([
      ["Restaurant A exemple", "R-10"],
      ["Restaurant B exemple", "R-20"],
    ]);
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBe("R-20");
    await expect(
      setSupplierCustomerRefs(R1.ctx, sup, [{ establishmentId: estB, customerRef: "r-10" }]),
    ).rejects.toBeInstanceOf(CustomerRefError);
    await setSupplierCustomerRefs(R1.ctx, sup, [{ establishmentId: estB, customerRef: "" }]);
    expect(await customerRefFor(db, R1.org.id, estB, sup)).toBeNull();
    // Fournisseur d'un autre compte, établissement hors périmètre, simple lecture : refusés.
    await expect(
      setSupplierCustomerRefs(R1.ctx, otherSup, [{ establishmentId: estA, customerRef: "X" }]),
    ).rejects.toBeInstanceOf(CustomerRefError);
    const onlyA: AccessContext = { ...R1.ctx, establishmentIds: [estA] };
    await expect(
      setSupplierCustomerRefs(onlyA, sup, [{ establishmentId: estB, customerRef: "X" }]),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await supplierCustomerRefs(onlyA, sup)).map((e) => e.name)).toEqual(["Restaurant A exemple"]);
    await expect(
      setSupplierCustomerRefs({ ...R1.ctx, role: "viewer" } as AccessContext, sup, []),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "supplier.customer_ref"));
    expect(audit.some((a) => (a.after as { source?: string } | null)?.source === "restaurant")).toBe(true);
  });
});
