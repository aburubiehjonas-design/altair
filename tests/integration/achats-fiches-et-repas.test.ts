import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelStaffMeal, listStaffMeals, recordStaffMeals } from "@/lib/services/haccp/staff-meals";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe, setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 14. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, farine: string;
const T = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fiches");
  const co = await createCompany(A.ctx, { legalName: "Fiches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Deux" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Minoterie Fictive" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "M-1",
    invoiceDate: addDays(T, -20),
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "2",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

const flour = { quantity: "1", unit: "kg" };
const portion = { quantity: "1", unit: "portion" };

describe("Fiches techniques", () => {
  it("allonger une préparation ne fait pas perdre leur coût aux plats qui l'utilisent (C03-140)", async () => {
    const make = async (name: string, sub: string | null) =>
      (
        await saveRecipe(A.ctx, null, {
          name,
          course: "preparation",
          portions: "1",
          lines: [sub ? { subRecipeId: sub, ...portion } : { itemId: farine, ...flour }],
        })
      ).id;
    const base = await make("Base", null);
    let top = base;
    for (const n of [2, 3, 4, 5]) top = await make(`Niveau ${n}`, top);
    expect((await getRecipe(A.ctx, top))!.cost.costPerPortion!.toFixed()).toBe("2.00");
    const extra = await make("Levain", null);
    await expect(
      saveRecipe(A.ctx, base, {
        name: "Base",
        course: "preparation",
        portions: "1",
        lines: [{ subRecipeId: extra, ...portion }],
      }),
    ).rejects.toThrow("« Niveau 5 » utilise cette fiche et dépasserait 5 niveaux");
    expect((await getRecipe(A.ctx, top))!.cost.costPerPortion!.toFixed()).toBe("2.00");
  });

  it("nom pris par une fiche archivée : le message le dit (C03-141)", async () => {
    const input = { name: "Tarte fine", course: "dessert", portions: "1", lines: [{ itemId: farine, ...flour }] };
    const { id } = await saveRecipe(A.ctx, null, input as never);
    await expect(saveRecipe(A.ctx, null, input as never)).rejects.toThrow("Une fiche technique porte déjà ce nom.");
    await setRecipeArchived(A.ctx, id, true);
    await expect(saveRecipe(A.ctx, null, { ...input, name: "TARTE FINE" } as never)).rejects.toThrow(
      "Une fiche archivée porte déjà ce nom",
    );
  });
});

describe("Repas du personnel", () => {
  it("l'écart inexpliqué signale les repas servis, annulés exclus (C03-142)", async () => {
    const count = async (day: string, quantity: string) => {
      const { id } = await createInventory(A.ctx, { establishmentId: est, countDate: day });
      await saveInventoryCounts(A.ctx, id, [{ itemId: farine, quantity }]);
      await validateInventory(A.ctx, id);
      return id;
    };
    const a = await count(addDays(T, -10), "10"),
      b = await count(addDays(T, -1), "7");
    const plat = (
      await saveRecipe(A.ctx, null, {
        name: "Pain du personnel",
        course: "plat",
        portions: "1",
        lines: [{ itemId: farine, ...flour }],
      } as never)
    ).id;
    const note = async () =>
      (await theoreticalGap(A.ctx, a, b)).figures.unexplained.warnings.filter((w) => w.includes("personnel"));
    expect(await note()).toEqual([]);
    const meal = (mealDate: string) =>
      recordStaffMeals(A.ctx, {
        establishmentId: est,
        mealDate,
        beneficiaryName: "Stagiaire",
        recipeId: plat,
        pricing: "offert",
      });
    await meal(addDays(T, -10)); // jour du premier inventaire : hors période
    await meal(addDays(T, -5));
    await meal(addDays(T, -4));
    expect((await note())[0]!.replace(/\s/g, " ")).toContain(
      "2 repas du personnel servis sur la période (4,00 € de coût matière) : non déduits",
    );
    for (const month of new Set([addDays(T, -5).slice(0, 7), addDays(T, -4).slice(0, 7)]))
      for (const m of await listStaffMeals(A.ctx, est, month))
        if (!m.cancelledAt) await cancelStaffMeal(A.ctx, m.id, "Saisie en double");
    expect(await note()).toEqual([]);
  });

  it("un responsable limité à son établissement n'enregistre pas de repas à un salarié d'un autre (C03-143)", async () => {
    const other = await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Nour",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Service",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    } as never);
    const limited: AccessContext = { ...A.ctx, establishmentIds: [est] };
    const recipeId = (
      await saveRecipe(A.ctx, null, {
        name: "Soupe",
        course: "plat",
        portions: "1",
        lines: [{ itemId: farine, ...flour }],
      } as never)
    ).id;
    const input = { establishmentId: est, mealDate: T, employeeIds: [other.id], recipeId, pricing: "offert" as const };
    await expect(recordStaffMeals(limited, input)).rejects.toThrow("Salarié introuvable.");
    expect((await recordStaffMeals(A.ctx, input)).count).toBe(1);
  });
});
