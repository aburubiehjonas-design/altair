import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import {
  createInventory,
  deleteDraftInventory,
  getInventory,
  countOpenInventories,
  listInventories,
  listItems,
  saveInventoryCounts,
  validateInventory,
} from "@/lib/services/purchasing/stock";
import { getRecipe, listRecipes, recipeItemOptions } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe, setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, estB: string, sup: string;
let beurre: string, farine: string, vin: string;
const line = (label: string, price: string, extra: Record<string, unknown> = {}) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
  ...extra,
});
const id = (name: string) => async () => (await listItems(A.ctx)).find((i) => i.name === name)!.id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Stock");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Stock SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Stock Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Stock Lyon" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Voisin Nice" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [line("Beurre", "8.00"), line("Farine", "1.20", { quantity: "25" })],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "W1",
    invoiceDate: "2026-10-28",
    lines: [line("Vin rouge", "6.00", { category: "beverage", unit: "L", quantity: "12", vatRate: "20" })],
  });
  beurre = await id("Beurre")();
  farine = await id("Farine")();
  vin = await id("Vin rouge")();
});
afterAll(async () => {
  await pool.end();
});

describe("Inventaires", () => {
  let first: string, second: string;
  it("crée, compte puis valide au dernier prix ≤ date ; l'inventaire validé est figé", async () => {
    first = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
    expect(
      await saveInventoryCounts(A.ctx, first, [
        { itemId: beurre, quantity: "2,5" },
        { itemId: farine, quantity: "" },
        { itemId: vin, quantity: "6" },
      ]),
    ).toBe(2);
    expect((await validateInventory(A.ctx, first)).toFixed()).toBe("56.00"); // 2,5 × 8 + 6 × 6
    await expect(saveInventoryCounts(A.ctx, first, [{ itemId: beurre, quantity: "1" }])).rejects.toThrow(/déjà validé/);
    await expect(deleteDraftInventory(A.ctx, first)).rejects.toThrow(/ne peut pas être supprimé/);
    // Garde-fou base de données : même en contournant le service.
    await expect(
      db.update(schema.inventoryLines).set({ quantity: "99" }).where(eq(schema.inventoryLines.inventoryId, first)),
    ).rejects.toThrow();
    await expect(
      db.update(schema.inventories).set({ totalValue: "1" }).where(eq(schema.inventories.id, first)),
    ).rejects.toThrow();
    await expect(db.delete(schema.inventories).where(eq(schema.inventories.id, first))).rejects.toThrow();
  });

  it("refuse la validation sans prix connu à la date, et un deuxième inventaire validé le même jour", async () => {
    const early = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-01" })).id;
    await saveInventoryCounts(A.ctx, early, [{ itemId: beurre, quantity: "1" }]);
    await expect(validateInventory(A.ctx, early)).rejects.toThrow(/Prix d'achat inconnu.*Beurre/);
    await deleteDraftInventory(A.ctx, early);
    const dup = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
    await saveInventoryCounts(A.ctx, dup, [{ itemId: beurre, quantity: "1" }]);
    await expect(validateInventory(A.ctx, dup)).rejects.toThrow(/déjà validé pour cet établissement/);
    await deleteDraftInventory(A.ctx, dup);
    await expect(
      saveInventoryCounts(A.ctx, (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-02" })).id, [
        { itemId: beurre, quantity: "abc" },
      ]),
    ).rejects.toThrow(/invalide/);
  });

  it("consommation = initial + achats (factures − avoirs, hors annulées) − final, par catégorie", async () => {
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F2",
      invoiceDate: "2026-11-10",
      lines: [line("Beurre", "9.00", { quantity: "5" })],
    }); // 45
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      kind: "credit_note",
      invoiceNumber: "A1",
      invoiceDate: "2026-11-12",
      lines: [line("Beurre", "9.00", { quantity: "1", trackPrice: false })],
    }); // −9
    const cancelled = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F3",
      invoiceDate: "2026-11-15",
      lines: [line("Farine", "1.00", { quantity: "100" })],
    });
    await cancelInvoice(A.ctx, { id: cancelled.id, reason: "doublon" });
    await createInvoice(A.ctx, {
      establishmentId: est2,
      supplierId: sup,
      invoiceNumber: "L1",
      invoiceDate: "2026-11-15",
      lines: [line("Beurre", "9.00", { quantity: "50" })],
    }); // autre établissement
    second = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-30" })).id;
    await saveInventoryCounts(A.ctx, second, [
      { itemId: beurre, quantity: "1" },
      { itemId: vin, quantity: "2" },
    ]);
    expect((await validateInventory(A.ctx, second)).toFixed()).toBe("21.00"); // 1 × 9 (dernier prix) + 2 × 6
    const c = await consumptionBetween(A.ctx, first, second);
    const food = c.byCategory.find((x) => x.category === "food")!;
    expect([
      food.opening.toFixed(),
      food.purchases.toFixed(),
      food.closing.toFixed(),
      food.consumption.toFixed(),
    ]).toEqual(["20.00", "36.00", "9.00", "47.00"]);
    const bev = c.byCategory.find((x) => x.category === "beverage")!;
    expect(bev.consumption.toFixed()).toBe("24.00");
    expect(c.total.consumption.toFixed()).toBe("71.00");
    await expect(consumptionBetween(A.ctx, second, first)).rejects.toThrow(/précéder/);
  });

  it("la liste donne le nombre de lignes et le chiffrage par groupe ; l'accueil Achats compte les inventaires ouverts (C10-067)", async () => {
    const list = await listInventories(A.ctx, [est]);
    const seen = list.map((r) => [r.inv.countDate, r.lines, r.liquide, r.solideAlimentaire, r.solideNonAlimentaire]);
    expect(seen).toEqual([
      ["2026-11-30", 2, "12.0000", "9.0000", null],
      ["2026-11-02", 0, null, null, null],
      ["2026-10-31", 2, "36.0000", "20.0000", null],
    ]);
    expect(await countOpenInventories(A.ctx, [est])).toBe(1);
    expect(await countOpenInventories(A.ctx, [])).toBe(0);
    expect(await countOpenInventories(B.ctx, [est])).toBe(0);
    await expect(countOpenInventories({ ...A.ctx, role: "staff" }, [est])).rejects.toThrow(PermissionDeniedError);
  });

  it("isole les organisations, respecte les établissements et les permissions", async () => {
    expect(await getInventory(B.ctx, first)).toBeNull();
    await expect(createInventory(B.ctx, { establishmentId: est, countDate: "2026-11-01" })).rejects.toThrow();
    expect(await listInventories(B.ctx, [estB])).toEqual([]);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(getInventory(restricted, first)).rejects.toThrow();
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect(await getInventory(viewer, first)).not.toBeNull();
    await expect(createInventory(viewer, { establishmentId: est, countDate: "2026-12-01" })).rejects.toThrow(
      PermissionDeniedError,
    );
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, first));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["inventory.create", "inventory.counts_saved", "inventory.validate"]),
    );
  });
});

/** Attend que `n` requêtes de la base de test soient bloquées sur un verrou (ordonnancement déterministe des courses). */
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query<{ n: number }>(
      "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if (r.rows[0]!.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucune requête en attente de verrou.");
}

describe("Inventaires : validations concurrentes", () => {
  it("refuse de valoriser des quantités réenregistrées pendant la validation", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est2, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "2" }]);
    const other = await pool.connect();
    try {
      // Un autre onglet enregistre de nouvelles quantités ; sa transaction n'est pas encore validée.
      await other.query("begin");
      await other.query("select id from inventories where id = $1 for update", [inv]);
      await other.query("delete from inventory_lines where inventory_id = $1", [inv]);
      await other.query(
        "insert into inventory_lines (organization_id, inventory_id, item_id, quantity) values ($1, $2, $3, '7')",
        [A.ctx.organizationId, inv, beurre],
      );
      const validation = validateInventory(A.ctx, inv);
      validation.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(validation).rejects.toThrow(/viennent d'être modifiées/);
    } finally {
      other.release();
    }
    expect((await getInventory(A.ctx, inv))!.inv.status).toBe("draft");
    expect((await validateInventory(A.ctx, inv)).toFixed()).toBe("63.00"); // 7 × 9 (facture L1)
    const lines = (await getInventory(A.ctx, inv))!.lines;
    expect(lines.map((l) => [l.line.quantity, l.line.value])).toEqual([["7.0000", "63.0000"]]);
  });

  it("refuse de réécrire ou supprimer un brouillon validé entre-temps", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est2, countDate: "2026-11-21" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "1" }]);
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("select id from inventories where id = $1 for update", [inv]);
      await other.query("update inventory_lines set unit_cost = '9', value = '9' where inventory_id = $1", [inv]);
      await other.query(
        "update inventories set status = 'validated', total_value = '9', validated_at = now() where id = $1",
        [inv],
      );
      const save = saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "4" }]);
      const del = deleteDraftInventory(A.ctx, inv);
      save.catch(() => {});
      del.catch(() => {});
      await waitForLockWaiters(2);
      await other.query("commit");
      await expect(save).rejects.toThrow(StockError);
      await expect(save).rejects.toThrow(/déjà validé/);
      await expect(del).rejects.toThrow(StockError);
    } finally {
      other.release();
    }
    const got = (await getInventory(A.ctx, inv))!;
    expect([got.inv.status, got.inv.totalValue, got.lines.map((l) => [l.line.quantity, l.line.value])]).toEqual([
      "validated",
      "9.0000",
      [["1.0000", "9.0000"]],
    ]);
  });
});

describe("Fiches techniques", () => {
  let rid: string;
  it("calcule le coût au dernier prix, convertit les unités, refuse l'incompatible", async () => {
    const r = await saveRecipe(A.ctx, null, {
      name: "Sablé breton",
      course: "dessert",
      portions: "10",
      sellingPriceTtc: "8,80",
      vatRate: "0.10",
      lines: [
        { itemId: beurre, quantity: "250", unit: "g" },
        { itemId: farine, quantity: "0,3", unit: "kg" },
      ],
    });
    rid = r.id;
    const got = (await getRecipe(A.ctx, rid))!;
    // Beurre : dernier prix 9,00 (toutes factures accessibles) × 0,25 = 2,25 ; farine 1,20 × 0,3 = 0,36 → 2,61 / 10
    expect(got.cost.totalCost!.toFixed()).toBe("2.61");
    expect(got.cost.costPerPortion!.toFixed()).toBe("0.26");
    expect(got.cost.foodCostPct!.toString()).toBe("3.3"); // 0,261 / 8 HT
    await expect(
      saveRecipe(A.ctx, null, {
        name: "Mauvais",
        course: "plat",
        portions: "1",
        lines: [{ itemId: beurre, quantity: "1", unit: "L" }],
      }),
    ).rejects.toThrow(/impossible/);
    await expect(
      saveRecipe(A.ctx, null, { name: "sablé breton", course: "plat", portions: "1", lines: [] }),
    ).rejects.toThrow(/déjà ce nom/);
    await expect(saveRecipe(A.ctx, null, { name: "Zéro", course: "plat", portions: "0", lines: [] })).rejects.toThrow();
  });

  it("modifie (remplace les lignes), archive et restaure", async () => {
    await saveRecipe(A.ctx, rid, {
      name: "Sablé breton",
      course: "dessert",
      portions: "10",
      sellingPriceTtc: "8,80",
      vatRate: "0.10",
      lines: [{ itemId: farine, quantity: "1", unit: "kg" }],
    });
    expect((await getRecipe(A.ctx, rid))!.lines).toHaveLength(1);
    await setRecipeArchived(A.ctx, rid, true);
    expect((await listRecipes(A.ctx)).map((r) => r.recipe.id)).not.toContain(rid);
    expect((await listRecipes(A.ctx, { includeArchived: true })).map((r) => r.recipe.id)).toContain(rid);
    await setRecipeArchived(A.ctx, rid, false);
    expect((await listRecipes(A.ctx)).map((r) => r.recipe.id)).toContain(rid);
  });

  it("isole les organisations et les permissions", async () => {
    expect(await getRecipe(B.ctx, rid)).toBeNull();
    await expect(saveRecipe(B.ctx, rid, { name: "Vol", course: "plat", portions: "1", lines: [] })).rejects.toThrow(
      /introuvable/,
    );
    await expect(
      saveRecipe(B.ctx, null, {
        name: "Vol",
        course: "plat",
        portions: "1",
        lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
      }),
    ).rejects.toThrow(/inconnu/);
    expect(await recipeItemOptions(B.ctx)).toEqual([]);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect(await getRecipe(viewer, rid)).not.toBeNull();
    await expect(saveRecipe(viewer, null, { name: "Non", course: "plat", portions: "1", lines: [] })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(setRecipeArchived(viewer, rid, true)).rejects.toThrow(PermissionDeniedError);
  });
});
