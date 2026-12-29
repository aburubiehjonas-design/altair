import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { createProduct } from "@/lib/services/purchasing/products";
import { duplicateRecipe, saveRecipe } from "@/lib/services/purchasing/recipes";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { setManager } from "@/lib/services/team/employee-file";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-362 et C12-363 : deux personnes relient deux fiches l'une à l'autre au même moment. Chacune, seule, est juste ;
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
