import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveShelfLife, shelfLifeSettings } from "@/lib/services/haccp/kitchen-labels";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import {
  getRotationSettings,
  saveRotationSettings,
  saveStockPreferences,
} from "@/lib/services/purchasing/theoretical-stock";
import { planningObjectives, savePlanningObjectives } from "@/lib/services/team/planning-strip";
import { mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 07 (Réglages), tour 29 : C07-087, 089 et 091.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, produit: string, plat: string;
/** Six connexions déjà ouvertes : sans cela, la première écriture finit avant que les autres ne commencent. */
const chauffer = () => Promise.all(Array.from({ length: 6 }, () => db.execute(sql`select pg_sleep(0.05)`)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partage");
  B = await makeTenant("Voisin");
  const societe = (await createCompany(A.ctx, { legalName: "Partage SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: societe, name: "Partage Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Grossiste fictif", email: "cde@grossiste.example" })).id;
  produit = (
    await createProduct(A.ctx, {
      name: "Crème",
      unit: "kg",
      category: "food",
      family: "Crèmerie",
      defaultSupplierId: sup,
      catalogPriceHt: "4",
    })
  ).id;
  plat = (
    await saveRecipe(A.ctx, null, {
      name: "Sauce fictive",
      course: "preparation",
      portions: "4",
      lines: [{ itemId: produit, quantity: "400", unit: "g" }],
    })
  ).id;
});
afterAll(() => pool.end());

describe("C07-087 : durée de conservation réglée par deux personnes", () => {
  const fiche = async () => (await shelfLifeSettings(A.ctx)).recipes.find((r) => r.id === plat)!;
  const journal = () =>
    db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, plat), eq(schema.auditLog.action, "kitchen_label.shelf_life")))
      .orderBy(schema.auditLog.createdAt);

  it("changer la consigne sur une page ancienne ne rallonge pas la durée raccourcie entre-temps", async () => {
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "5", storageNote: "" });
    const vu = { days: "5", storageNote: "" };
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "2", storageNote: "" }, undefined, vu);
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "5", storageNote: "Froid" }, undefined, vu);
    expect(await fiche()).toMatchObject({ shelfLifeDays: 2, storageNote: "Froid" });
    expect((await journal()).at(-1)!.before).toMatchObject({ days: 2, storageNote: null });
  });
  it("même durée changée des deux côtés : refusée une fois, avec la valeur de l'autre", async () => {
    const mien = { target: "recipe" as const, id: plat, days: "4", storageNote: "Froid" };
    await expect(saveShelfLife(A.ctx, mien, undefined, { days: "5", storageNote: "Froid" })).rejects.toThrow(/J\+2/);
    expect((await fiche()).shelfLifeDays).toBe(2);
    await saveShelfLife(A.ctx, mien, undefined, { days: "2", storageNote: "Froid" });
    expect((await fiche()).shelfLifeDays).toBe(4);
  });
  it("rien de changé : rien au journal ; vider exprès vide ; produit d'un autre compte introuvable", async () => {
    const n = (await journal()).length;
    const vu = { days: "4", storageNote: "Froid" };
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, ...vu }, undefined, vu);
    expect(await journal()).toHaveLength(n);
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "", storageNote: "Froid" }, undefined, vu);
    expect((await fiche()).shelfLifeDays).toBeNull();
    await saveShelfLife(A.ctx, { target: "thaw", id: produit, days: "3" }, undefined, { days: "", storageNote: "" });
    await saveShelfLife(A.ctx, { target: "item", id: produit, days: "2" }, undefined, { days: "", storageNote: "" });
    const p = (await shelfLifeSettings(A.ctx)).items.find((i) => i.id === produit)!;
    expect([p.openedShelfLifeDays, p.thawedShelfLifeDays]).toEqual([2, 3]);
    await expect(saveShelfLife(B.ctx, { target: "item", id: produit, days: "9" })).rejects.toThrow(/introuvable/);
  });
});

describe("C07-089 : réglages de rotation du stock", () => {
  it("le seuil de l'une et la période de l'autre restent, même envoyés en même temps", async () => {
    await saveRotationSettings(A.ctx, est, { overstockDays: "60", lookbackDays: "28" });
    await chauffer();
    await Promise.all([
      saveRotationSettings(
        A.ctx,
        est,
        { overstockDays: "30", lookbackDays: "28" },
        undefined,
        new Set(["lookbackDays"]),
      ),
      saveRotationSettings(
        A.ctx,
        est,
        { overstockDays: "60", lookbackDays: "14" },
        undefined,
        new Set(["overstockDays"]),
      ),
    ]);
    expect(await getRotationSettings(A.ctx, est)).toMatchObject({ overstockDays: 30, lookbackDays: 14 });
  });
  it("la base du stock de l'une et le préavis de péremption de l'autre restent (C12-196)", async () => {
    await saveStockPreferences(A.ctx, est, { levelBasis: "compte", expiryAlertDays: "2" });
    await chauffer();
    await Promise.all([
      saveStockPreferences(A.ctx, est, { levelBasis: "theorique" }),
      saveStockPreferences(A.ctx, est, { expiryAlertDays: "5" }),
    ]);
    expect(await getRotationSettings(A.ctx, est)).toMatchObject({ levelBasis: "theorique", expiryAlertDays: 5 });
  });
});

describe("C07-091 : objectifs du planning", () => {
  it("deux objectifs changés en même temps sont gardés tous les deux", async () => {
    const lundi = mondayOf(todayParis());
    await savePlanningObjectives(A.ctx, est, lundi, { maxWeeklyHours: "200", maxCostPct: "35" });
    await chauffer();
    await Promise.all([
      savePlanningObjectives(A.ctx, est, lundi, { maxWeeklyHours: "180" }),
      savePlanningObjectives(A.ctx, est, lundi, { maxCostPct: "30" }),
      savePlanningObjectives(A.ctx, est, lundi, { minProductivityHt: "70" }),
    ]);
    const { current } = await planningObjectives(A.ctx, est, todayParis());
    expect(current).toMatchObject({ maxWeeklyHours: "180.00", maxCostPct: "30.00", minProductivityHt: "70.00" });
  });
});
