import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

// C12-171 (audit 360° base et code) : deux inventaires comptés en fûts, puis le produit passe au litre. Données fictives uniquement.
const VENTES =
  "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva\n" +
  "article;2026-11-05;20:00;T-1;1;Soirée bière;3;600,00;20\n";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, fut: string, inv1: string, inv2: string;
const count = async (date: string, quantity: string) => {
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: date })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: fut, quantity }]);
  await validateInventory(A.ctx, inv);
  return inv;
};
const ligne = async () => (await theoreticalGap(A.ctx, inv1, inv2)).rows.find((r) => r.item.id === fut)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ancienne unité");
  const co = await createCompany(A.ctx, { legalName: "Unité SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar Test" })).id;
  fut = (await createProduct(A.ctx, { name: "Fût bière 30L", unit: "fût", category: "beverage", catalogPriceHt: "51" }))
    .id;
  // Prix connu avant le premier inventaire.
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-10-01" }).where(eq(schema.purchaseItems.id, fut));
  const recipe = await saveRecipe(A.ctx, null, {
    name: "Bière du mois",
    course: "boisson",
    portions: "1",
    lines: [{ itemId: fut, quantity: "1", unit: "fût" }],
  });
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: VENTES,
    today: "2026-11-29",
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  await setProductMapping(A.ctx, { label: "Soirée bière", recipeId: recipe.id, portionsPerSale: "1" });
  inv1 = await count("2026-11-01", "5");
  inv2 = await count("2026-11-15", "2");
});
afterAll(async () => {
  await pool.end();
});

it("avant le passage au litre, l'écart se lit en fûts", async () => {
  const r = await ligne();
  expect([r.covered, r.actual.toString(), r.theoretical?.toString(), r.openingOldUnit]).toEqual([
    true,
    "3",
    "3",
    false,
  ]);
  expect(r.values.unexplained!.toFixed()).toBe("0.00");
});

it("après, 3 fûts ne sont pas comparés aux 90 litres des fiches", async () => {
  await convertItemToContentUnit(A.ctx, fut);
  const r = await ligne();
  expect([r.covered, r.uncountedAtClose, r.openingOldUnit, r.closingOldUnit]).toEqual([false, false, true, true]);
  // Le montant consommé reste juste : 3 fûts à 51 €.
  expect(r.values.actual!.toFixed()).toBe("153.00");
  expect(r.warnings.join(" ")).toContain("Compté avant son passage en « L »");
  expect((await theoreticalGap(A.ctx, inv1, inv2)).figures.unexplained.value).toBeNull();
});

it("un produit converti entre les deux inventaires n'est pas annoncé « laissé vide » (C12-195)", async () => {
  // La conversion date le prix du jour : il était connu avant cet inventaire.
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-10-01" }).where(eq(schema.purchaseItems.id, fut));
  const inv3 = await count("2026-11-28", "60");
  const g = await theoreticalGap(A.ctx, inv2, inv3);
  const said = g.countWarnings.join(" ");
  expect(said).toContain("1 produit dont l'unité a changé entre les deux inventaires");
  expect(said).not.toContain("laissé vide");
  // Seul produit compté, et il est exclu : toujours aucun total.
  expect([g.closingIncomplete, g.figures.actual.value]).toEqual([true, null]);
});
