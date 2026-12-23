/**
 * C03-024 (audit 360° Achats) : la mercuriale d'un second fournisseur ne remplace pas le prix du fournisseur habituel, et une
 * mercuriale datée du passé ou du futur ne change pas le prix du jour.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct, getProduct } from "@/lib/services/purchasing/products";
import { getRecipe, saveRecipe } from "@/lib/services/purchasing/recipes";
import { applyPriceList, previewPriceList, recentPriceChanges } from "@/lib/services/purchasing/price-import";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers";
import { parisToday } from "@/lib/services/purchasing/stock";
import { extractPriceRows, readTable } from "@/lib/imports/price-list";
import { makeTenant, resetTestDatabase } from "./helpers";

const today = parisToday();
const rows = (price: string) =>
  extractPriceRows(readTable("t.csv", new TextEncoder().encode(`Désignation;Prix HT\nBeurre doux;${price}\n`))).rows;
let A: Awaited<ReturnType<typeof makeTenant>>;
let habituel: string, second: string, beurre: string, recipe: string;
const cost = async () => (await getRecipe(A.ctx, recipe))!.cost.totalCost!.toFixed();
const apply = (supplierId: string, priceHt: string, effectiveDate: string) =>
  applyPriceList(A.ctx, supplierId, { fileName: "t.csv", effectiveDate, lines: [{ itemId: beurre, priceHt }] });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Second");
  const co = await createCompany(A.ctx, { legalName: "Second SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Second Paris" });
  habituel = (await createSupplier(A.ctx, { name: "Habituel" })).id;
  second = (await createSupplier(A.ctx, { name: "Second" })).id;
  beurre = (
    await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", defaultSupplierId: habituel })
  ).id;
  await apply(habituel, "8", addDays(today, -20));
  recipe = (
    await saveRecipe(A.ctx, null, {
      name: "Beurre blanc",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("mercuriale d'un second fournisseur", () => {
  it("garde le prix et le coût du fournisseur habituel, crée l'offre du second", async () => {
    const [line] = await previewPriceList(A.ctx, second, rows("12"), "unit");
    expect([line!.oldPrice, line!.status]).toEqual([null, "nouveau"]); // pas une « hausse » de 50 % entre deux fournisseurs
    const r = await apply(second, "12", today);
    expect([r.applied, r.increases, r.strongIncreases]).toEqual([1, 0, 0]);
    expect((await getProduct(A.ctx, beurre))!.item.catalogPriceHt).toBe("8.000000");
    expect(await cost()).toBe("8.00");
    const item = { id: beurre, unit: "kg", supplierRef: null };
    expect((await offerPricesFor(A.ctx, second, [item])).get(beurre)!.price).toBe("12.000000");
  });

  it("compare ensuite le second fournisseur à son propre prix, et le garde dans son historique", async () => {
    const [line] = await previewPriceList(A.ctx, second, rows("15"), "unit");
    expect([line!.oldPrice, line!.variation!.toString()]).toEqual(["12", "25"]);
    const r = await apply(second, "15", today);
    expect(r.strongIncreases).toBe(1);
    const h = await recentPriceChanges(A.ctx, { since: addDays(today, -30), supplierId: second });
    expect(h.map((x) => [x.c.oldPriceHt, x.c.newPriceHt])).toEqual([
      ["12.000000", "15.000000"],
      [null, "12.000000"],
    ]);
    const own = await recentPriceChanges(A.ctx, { since: addDays(today, -30), supplierId: habituel });
    expect(own.map((x) => x.c.newPriceHt)).toEqual(["8.000000"]);
  });
});

describe("date d'application", () => {
  it("une mercuriale plus ancienne que le prix en cours ne le remplace pas", async () => {
    await apply(habituel, "7", addDays(today, -60));
    expect((await getProduct(A.ctx, beurre))!.item.catalogPriceHt).toBe("8.000000");
    expect(await cost()).toBe("8.00");
  });
  it("une mercuriale à venir n'est pas utilisée avant sa date", async () => {
    await apply(habituel, "9", addDays(today, 9));
    expect(await cost()).toBe("8.00");
    const item = { id: beurre, unit: "kg", supplierRef: null };
    expect((await offerPricesFor(A.ctx, habituel, [item])).get(beurre)!.price).toBe("8.000000");
  });
  it("à venir sur un produit dont le prix vient de sa fiche : le prix de la fiche reste celui du jour", async () => {
    const p = await createProduct(A.ctx, {
      name: "Farine",
      unit: "kg",
      category: "food",
      defaultSupplierId: habituel,
      catalogPriceHt: "2",
    });
    await applyPriceList(A.ctx, habituel, {
      fileName: "t.csv",
      effectiveDate: addDays(today, 9),
      lines: [{ itemId: p.id, priceHt: "3" }],
    });
    const r = await saveRecipe(A.ctx, null, {
      name: "Pâte",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: p.id, quantity: "1", unit: "kg" }],
    });
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("2.00");
    const changes = await db
      .select()
      .from(schema.catalogPriceChanges)
      .where(eq(schema.catalogPriceChanges.itemId, p.id));
    expect(changes.length).toBe(2);
  });
});
