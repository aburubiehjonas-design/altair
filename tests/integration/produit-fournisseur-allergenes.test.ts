import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C12-280 : la fiche produit dit que les allergènes sont à revérifier quand le fournisseur habituel change. */
let A: Awaited<ReturnType<typeof makeTenant>>;
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: A.ctx }) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let itemId: string, supA: string, supB: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Étiquette");
  supA = (await createSupplier(A.ctx, { name: "Laiterie A" })).id;
  supB = (await createSupplier(A.ctx, { name: "Laiterie B" })).id;
  itemId = (
    await createProduct(A.ctx, {
      name: "Crème 35 %",
      unit: "L",
      category: "food",
      allergens: ["lait"],
      defaultSupplierId: supA,
      allergensVerified: true,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const save = async (supplier: string, checked: boolean) => {
  const { saveProductAction } = await import("@/app/(app)/stocks/product-actions");
  const f = new FormData();
  for (const [k, v] of Object.entries({
    id: itemId,
    name: "Crème 35 %",
    unit: "L",
    category: "food",
    allergens: "lait",
    allergensVerifiedShown: "1",
    defaultSupplierId: supplier,
  }))
    f.set(k, v);
  if (checked) f.set("allergensVerified", "1");
  return saveProductAction({ status: "idle", message: null }, f);
};

describe("Fiche produit : nouveau fournisseur et allergènes", () => {
  it("dit de relire l'étiquette, puis plus rien à l'enregistrement suivant", async () => {
    expect(await save(supA, true)).toEqual({ status: "success", message: "Produit enregistré." });
    const r = await save(supB, true);
    expect(r.status).toBe("success");
    expect(r.message).toContain("relisez son étiquette");
    // La case est alors décochée à l'écran : rien ne déclare les allergènes vérifiés à la place de la personne.
    expect(await save(supB, false)).toEqual({ status: "success", message: "Produit enregistré." });
    const { rows } = await pool.query(`SELECT allergens_verified_at FROM purchase_items WHERE id = $1`, [itemId]);
    expect(rows[0].allergens_verified_at).toBeNull();
  });
});
