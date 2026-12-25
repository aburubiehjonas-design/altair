import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  createSupplier,
  getSupplier,
  listSupplierFamilies,
  setSuppliersFamily,
  updateSupplier,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let metro: string, primeur: string, voisin: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fam");
  B = await makeTenant("FamVoisin");
  metro = (await createSupplier(A.ctx, { name: "Metro fictif", family: "epicerie" })).id;
  primeur = (await createSupplier(A.ctx, { name: "Primeur fictif" })).id;
  voisin = (await createSupplier(B.ctx, { name: "Voisin fictif", family: "Truffes du voisin" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Familles de fournisseurs (v0.362)", () => {
  it("ramène la famille saisie à une famille prédéfinie, ou crée la nouvelle", async () => {
    expect((await getSupplier(A.ctx, metro))!.family).toBe("Épicerie");
    await updateSupplier(A.ctx, primeur, { name: "Primeur fictif", family: "Champignons" });
    expect((await getSupplier(A.ctx, primeur))!.family).toBe("Champignons");
    const fams = await listSupplierFamilies(A.ctx);
    expect(fams).toContain("Champignons");
    expect(fams).toContain("Boucherie");
    expect(fams).not.toContain("Truffes du voisin");
  });

  it("change la famille des fournisseurs cochés, avec journal", async () => {
    const r = await setSuppliersFamily(A.ctx, [metro, primeur], "fruits et legumes");
    expect(r).toEqual({ updated: 2, family: "Fruits et légumes" });
    expect((await getSupplier(A.ctx, metro))!.family).toBe("Fruits et légumes");
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "supplier.family")),
      );
    expect(logs.length).toBe(2);
    await setSuppliersFamily(A.ctx, [primeur], "");
    expect((await getSupplier(A.ctx, primeur))!.family).toBeNull();
  });

  it("ne touche jamais un fournisseur d'un autre compte et respecte les droits", async () => {
    await expect(setSuppliersFamily(A.ctx, [metro, voisin], "Boucherie")).rejects.toThrow(/n'existe plus/);
    expect((await getSupplier(B.ctx, voisin))!.family).toBe("Truffes du voisin");
    expect((await getSupplier(A.ctx, metro))!.family).toBe("Fruits et légumes");
    await expect(setSuppliersFamily({ ...A.ctx, role: "viewer" }, [metro], "Boucherie")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});
