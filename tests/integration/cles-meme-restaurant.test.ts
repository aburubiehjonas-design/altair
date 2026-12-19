import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ORG_KEYS } from "@/lib/db/org-keys";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit d'architecture ARC-02 (v0.624) : la base refuse qu'une ligne d'un restaurant pointe vers le salarié, le fournisseur,
 * le produit… d'un AUTRE restaurant (clés composites (organization_id, colonne) de la migration 0270). Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, empA: string, supA: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cles A");
  B = await makeTenant("Cles B");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Cles A SAS" })).id,
      name: "Cles Paris",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Cles B SAS" })).id,
      name: "Cles Lyon",
    })
  ).id;
  empA = (
    await createEmployee(A.ctx, {
      establishmentId: estA,
      team: "Salle",
      firstName: "Alix",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  supA = (await createSupplier(A.ctx, { name: "Fournisseur A" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Nom de la contrainte refusée par PostgreSQL (null si l'écriture passe). */
async function refusedBy(write: PromiseLike<unknown>): Promise<string | null> {
  try {
    await write;
    return null;
  } catch (e) {
    const cause = (e as { cause?: { constraint?: string } }).cause;
    return cause?.constraint ?? (e as { constraint?: string }).constraint ?? "autre erreur";
  }
}

const order = (organizationId: string, establishmentId: string, supplierId: string) =>
  db.insert(schema.purchaseOrders).values({
    organizationId,
    establishmentId,
    supplierId,
    expectedDate: "2026-03-02",
    createdBy: A.ctx.userId!,
  });

const shift = (organizationId: string, establishmentId: string, employeeId: string) =>
  db.insert(schema.shifts).values({
    createdBy: A.ctx.userId!,
    organizationId,
    establishmentId,
    employeeId,
    team: "Salle",
    date: "2026-03-02",
    startTime: "10:00",
    endTime: "15:00",
  });

describe("clés « même restaurant » (ARC-02)", () => {
  it("toutes les clés de la liste existent et sont validées", async () => {
    const r = await pool.query<{ conname: string; convalidated: boolean }>(
      "SELECT conname, convalidated FROM pg_constraint WHERE contype = 'f' AND conname LIKE '%\\_org\\_fk'",
    );
    expect(r.rows.length).toBe(ORG_KEYS.length);
    expect(r.rows.every((x) => x.convalidated)).toBe(true);
  });

  it("un shift du restaurant B ne peut pas viser un salarié du restaurant A", async () => {
    expect(await refusedBy(shift(B.org.id, estB, empA))).toBe("shifts_employee_id_org_fk");
    // Le même shift dans le restaurant A passe.
    expect(await refusedBy(shift(A.org.id, estA, empA))).toBeNull();
  });

  it("une commande du restaurant B ne peut pas viser un fournisseur du restaurant A", async () => {
    expect(await refusedBy(order(B.org.id, estB, supA))).toBe("purchase_orders_supplier_id_org_fk");
    expect(await refusedBy(order(A.org.id, estA, supA))).toBeNull();
  });

  it("supprimer un salarié garde le comportement d'avant (cascade sur ses shifts)", async () => {
    await db.delete(schema.employees).where(eq(schema.employees.id, empA));
    const left = await pool.query("SELECT count(*)::int AS n FROM shifts WHERE employee_id = $1", [empA]);
    expect(left.rows[0].n).toBe(0);
  });
});
