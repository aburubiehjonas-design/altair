import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import { listItems } from "@/lib/services/purchasing/stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import {
  SalesRecipeError,
  computeTheoreticalUnchecked,
  deleteProductMapping,
  ignoreProduct,
  listProductMappings,
  parseMappingScope,
  setProductMapping,
} from "@/lib/services/purchasing/sales-recipes";
import { mappingAt } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const SALES =
  [
    "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva",
    "article;2026-11-02;12:00;T-1;1;Tarte;10;66,00;10",
    "article;2026-11-20;12:00;T-2;1;Tarte;10;66,00;10",
  ].join("\n") + "\n";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, farine: string, petite: string, grande: string;
const flour = async () =>
  (await computeTheoreticalUnchecked(A.ctx, [est], "2026-11-01", "2026-11-30")).theoretical.byItem
    ?.get(farine)
    ?.toString() ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Correspondances");
  const co = await createCompany(A.ctx, { legalName: "Corr SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Corr Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "25",
        unit: "kg",
        unitPriceHt: "1.20",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  farine = (await listItems(A.ctx)).find((i) => i.name === "Farine")!.id;
  petite = (
    await saveRecipe(A.ctx, null, {
      name: "Tarte petite",
      course: "dessert",
      portions: "1",
      lines: [{ itemId: farine, quantity: "100", unit: "g" }],
    })
  ).id;
  grande = (
    await saveRecipe(A.ctx, null, {
      name: "Tarte grande",
      course: "dessert",
      portions: "1",
      lines: [{ itemId: farine, quantity: "200", unit: "g" }],
    })
  ).id;
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "v.csv",
    content: SALES,
    today: "2026-11-29",
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
});
afterAll(async () => {
  await pool.end();
});

describe("Correspondances Ventes ↔ fiches datées", () => {
  it("règle pure : première entrée encore valide, sinon l'actuelle", () => {
    const h = [
      { validUntil: "2026-11-14", v: "a" },
      { validUntil: "2026-11-24", v: "b" },
    ];
    expect(mappingAt("c", h, "2026-11-02", (x) => x.v)).toBe("a");
    expect(mappingAt("c", h, "2026-11-20", (x) => x.v)).toBe("b");
    expect(mappingAt("c", h, "2026-11-25", (x) => x.v)).toBe("c");
    expect(parseMappingScope("")).toBe("toujours");
    expect(() => parseMappingScope("2199-01-01")).toThrow(SalesRecipeError);
  });

  it("une association créée vaut pour toutes les ventes ; un changement daté garde l'ancienne pour les ventes d'avant", async () => {
    await setProductMapping(A.ctx, { label: "Tarte", recipeId: petite });
    expect(await flour()).toBe("2");
    await setProductMapping(A.ctx, { label: "Tarte", recipeId: grande, scope: { from: "2026-11-15" } });
    expect(await flour()).toBe("3"); // 10 × 100 g avant le 15, 10 × 200 g après
    await expect(
      setProductMapping(A.ctx, { label: "Tarte", recipeId: petite, scope: { from: "2026-11-10" } }),
    ).rejects.toThrow(/déjà daté/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "sales.product_recipe.set"),
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
        ),
      );
    expect(audit.map((a) => (a.after as { previousValidUntil?: string }).previousValidUntil)).toContain("2026-11-14");
  });

  it("hors stock et suppression datés ; correction « toutes les ventes » efface l'historique", async () => {
    await ignoreProduct(A.ctx, "Tarte", undefined, undefined, { from: "2026-11-25" });
    expect(await flour()).toBe("3");
    await deleteProductMapping(A.ctx, (await listProductMappings(A.ctx))[0]!.id, undefined, { from: "2026-11-28" });
    expect(await flour()).toBe("3");
    // Recréée après suppression : l'historique des ventes passées est gardé.
    const again = await setProductMapping(A.ctx, { label: "Tarte", recipeId: petite });
    expect(again.olderUntil).toBe("2026-11-27"); // l'écran le dit (C03-333)
    expect(await flour()).toBe("3");
    // Correction « toutes les ventes » d'une association existante : l'historique est effacé.
    await setProductMapping(A.ctx, { label: "Tarte", recipeId: grande, scope: "toujours" });
    expect(await flour()).toBe("4");
    expect(
      await db
        .select()
        .from(schema.salesProductRecipeHistory)
        .where(eq(schema.salesProductRecipeHistory.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
  });
});
