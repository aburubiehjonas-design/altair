import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { applyInventoryImport } from "@/lib/services/purchasing/inventory-import";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { createInventory, saveInventoryCounts } from "@/lib/services/purchasing/stock";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { createProduct } from "@/lib/services/purchasing/products";
import { duplicateRecipe, saveRecipe } from "@/lib/services/purchasing/recipes";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { setManager } from "@/lib/services/team/employee-file";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-362 à C12-364 : deux personnes relient deux fiches l'une à l'autre au même moment. Chacune, seule, est juste ;
// les deux ensemble feraient une boucle, ou une dose dans une unité qui n'existe plus. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** `premier` écrit et garde sa transaction ouverte ; `second` part pendant ce temps, puis `premier` est validé. */
async function pendant(premier: (tx: DB) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx: Tx) => {
    await premier(tx as unknown as DB);
    suite = Promise.allSettled([second()]);
    await new Promise((r) => setTimeout(r, 400));
  });
  return (await suite!)[0]!;
}
const refus = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? String(r.reason?.message) : "accepté");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Liens simultanés");
  const co = await createCompany(A.ctx, { legalName: "Liens simultanés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("fiches recettes reliées à deux", () => {
  type Ligne = { itemId?: string; subRecipeId?: string; quantity: string; unit: string };
  const saisie = (name: string, lines: Ligne[], rendement?: [string, string]) => ({
    name,
    course: "preparation" as const,
    portions: "1",
    lines,
    ...(rendement ? { yieldQuantity: rendement[0], yieldUnit: rendement[1] } : {}),
  });
  const fiche = async (name: string, lines: Ligne[] = [], r?: [string, string]) =>
    (await saveRecipe(A.ctx, null, saisie(name, lines, r) as never)).id;
  const portion = (id: string): Ligne => ({ subRecipeId: id, quantity: "1", unit: "portion" });

  it("deux préparations qui s'utilisent l'une l'autre : la seconde est refusée", async () => {
    const [sauce, fond] = [await fiche("Sauce"), await fiche("Fond")];
    const r = await pendant(
      (tx) => saveRecipe(A.ctx, sauce, saisie("Sauce", [portion(fond)]) as never, tx),
      () => saveRecipe(A.ctx, fond, saisie("Fond", [portion(sauce)]) as never),
    );
    expect(refus(r)).toContain("ne peut pas s'utiliser elle-même");
  });

  it("préparation prise au kilo pendant que son rendement passe en litres : la seconde est refusée", async () => {
    const puree = await fiche("Purée", [], ["2", "kg"]);
    const plat = await fiche("Plat");
    const r = await pendant(
      (tx) => saveRecipe(A.ctx, puree, saisie("Purée", [], ["2", "L"]) as never, tx),
      () => saveRecipe(A.ctx, plat, saisie("Plat", [{ subRecipeId: puree, quantity: "1", unit: "kg" }]) as never),
    );
    expect(refus(r)).toContain("unité kg impossible");
  });

  it("rendement changé pendant qu'un plat prend la préparation au kilo : le changement est refusé", async () => {
    const puree = await fiche("Écrasé", [], ["2", "kg"]);
    const plat = await fiche("Assiette");
    const r = await pendant(
      (tx) =>
        saveRecipe(A.ctx, plat, saisie("Assiette", [{ subRecipeId: puree, quantity: "1", unit: "kg" }]) as never, tx),
      () => saveRecipe(A.ctx, puree, saisie("Écrasé", [], ["2", "L"]) as never),
    );
    expect(refus(r)).toContain("gardez une unité de rendement compatible");
  });

  it("produit compté en litres pendant qu'une fiche le dose au fût : la fiche est refusée", async () => {
    const fut = await createProduct(A.ctx, {
      name: "Bière fictive",
      unit: "fût",
      category: "beverage",
      netQuantity: "30",
      netUnit: "L",
    } as never);
    const r = await pendant(
      (tx) => convertItemToContentUnit(A.ctx, fut.id, tx),
      () => fiche("Soirée", [{ itemId: fut.id, quantity: "1", unit: "fût" }]),
    );
    expect(refus(r)).toMatch(/fût/);
  });

  it("fiche dupliquée pendant que son produit passe en litres : la copie suit la nouvelle unité", async () => {
    const fut = await createProduct(A.ctx, {
      name: "Cidre fictif",
      unit: "fût",
      category: "beverage",
      netQuantity: "30",
      netUnit: "L",
    } as never);
    const id = await fiche("Goûter", [{ itemId: fut.id, quantity: "1", unit: "fût" }]);
    const r = await pendant(
      (tx) => convertItemToContentUnit(A.ctx, fut.id, tx),
      () => duplicateRecipe(A.ctx, id),
    );
    expect(refus(r)).toBe("accepté");
    const lignes = await db
      .select({ unit: schema.recipeLines.unit })
      .from(schema.recipeLines)
      .where(eq(schema.recipeLines.itemId, fut.id));
    expect(lignes.map((l) => l.unit)).toEqual(["L", "L"]);
  });

  it("dix fiches enregistrées ensemble : toutes gardées, chacune se lit", async () => {
    const base = await fiche("Base commune");
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => fiche(`Ensemble ${i}`, [portion(base)])));
    for (const id of ids) expect((await getRecipe(A.ctx, id))!.recipe.id).toBe(id);
  });
});

describe("produit passé en litres pendant une saisie en fûts", () => {
  const jour = "2026-01-15";
  let n = 0;
  const fut = async () =>
    (
      await createProduct(A.ctx, {
        name: `Fût fictif ${++n}`,
        unit: "fût",
        category: "beverage",
        netQuantity: "30",
        netUnit: "L",
      } as never)
    ).id;
  const lot = (itemId: string, unit?: string) =>
    addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId,
      kind: "dlc",
      expiresOn: "2026-03-01",
      receivedOn: jour,
      quantity: "4",
      unit,
    });
  const importer = (itemId: string, unit?: string) =>
    applyInventoryImport(A.ctx, {
      establishmentId: est,
      countDate: jour,
      fileName: "comptage.csv",
      lines: [{ itemId, quantity: "4", unit }],
    });

  it("fichier d'inventaire relu avant le passage en litres : refusé, aucun inventaire créé", async () => {
    const id = await fut();
    await convertItemToContentUnit(A.ctx, id);
    await expect(importer(id, "fût")).rejects.toThrow("se compte maintenant en L");
    expect(await db.select().from(schema.inventories)).toHaveLength(0);
    await expect(importer(id, "L")).resolves.toMatchObject({ lines: 1 });
  });

  it("lot saisi sur une page ouverte avant le passage en litres : refusé", async () => {
    const id = await fut();
    await convertItemToContentUnit(A.ctx, id);
    await expect(lot(id, "fût")).rejects.toThrow("se compte maintenant en L");
    expect((await lot(id, "L")).quantity).toBe("4.0000");
  });

  it("au même instant : comptage, seuil, perte, lot et import sont refusés, rien n'est écrit", async () => {
    const inv = await createInventory(A.ctx, { establishmentId: est, countDate: jour });
    const gestes: ((id: string) => Promise<unknown>)[] = [
      (id) =>
        saveInventoryCounts(A.ctx, inv.id, [{ itemId: id, quantity: "4", unit: "fût" }], undefined, { merge: true }),
      (id) => saveStockSettings(A.ctx, est, [{ itemId: id, minStock: "2", targetStock: "4", unit: "fût" }]),
      (id) =>
        recordLoss(A.ctx, {
          establishmentId: est,
          itemId: id,
          lossDate: jour,
          quantity: "1",
          unit: "fût",
          reason: LOSS_REASONS[0]!.code,
        }),
      (id) => lot(id, "fût"),
      (id) => importer(id, "fût"),
    ];
    const vus: string[] = [];
    for (const geste of gestes) {
      const id = await fut();
      vus.push(
        refus(
          await pendant(
            (tx) => convertItemToContentUnit(A.ctx, id, tx),
            () => geste(id),
          ),
        ),
      );
    }
    for (const v of vus) expect(v).toContain("se compte maintenant en L");
    expect(await db.select().from(schema.stockLosses)).toHaveLength(0);
  });
});

describe("responsables hiérarchiques", () => {
  const salarie = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Exemple",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      } as never)
    ).id;
  it("deux personnes déclarées responsables l'une de l'autre au même moment : la seconde est refusée", async () => {
    const [a, b] = [await salarie("Un"), await salarie("Deux")];
    const r = await pendant(
      (tx) => setManager(A.ctx, a, b, tx),
      () => setManager(A.ctx, b, a),
    );
    expect(refus(r)).toContain("boucle");
    const boucles = await db.execute(
      sql`SELECT 1 FROM employees x JOIN employees y ON y.id = x.manager_id WHERE y.manager_id = x.id`,
    );
    expect(boucles.rows).toHaveLength(0);
    const [fiche] = await db.select().from(schema.employees).where(eq(schema.employees.id, a));
    expect(fiche!.managerId).toBe(b);
  });
});
