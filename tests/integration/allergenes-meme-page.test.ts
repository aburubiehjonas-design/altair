/**
 * CA10-13 : une page garde l'empreinte des fiches qu'elle a déjà lues. Une fiche changée pendant ce temps ne doit pas laisser
 * d'anciens allergènes gardés pour les pages suivantes, ni pour la page publique du QR code.
 */
import { sql } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ lu: new Map<unknown, Map<string, unknown>>() }));
// Le `cache` de React ne garde rien hors d'une page : ici, il garde jusqu'à `nouvellePage`.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache:
    <A extends unknown[], V>(f: (...a: A) => V) =>
    (...a: A): V => {
      const vus = page.lu.get(f) ?? new Map<string, unknown>();
      page.lu.set(f, vus);
      const k = JSON.stringify(a);
      if (!vus.has(k)) vus.set(k, f(...a));
      return vus.get(k) as V;
    },
}));
const nouvellePage = () => page.lu.clear();

import { LectureGardee } from "@/lib/cache/empreinte";
import { parAffichage } from "@/lib/cache/par-affichage";
import { db } from "@/lib/db/pool";
import { allergenDishesUnchecked } from "@/lib/services/haccp/allergen-matrix";
import { loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes-graphe";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Allergènes");
  await db.execute(sql`INSERT INTO recipes (organization_id, name, course, portions, selling_price_ttc, created_by)
    VALUES (${A.ctx.organizationId}, 'Quiche', 'plat', 1, 12, ${A.ctx.userId})`);
});

it("une fiche changée pendant l'ouverture d'une page est vue par la page suivante", async () => {
  const org = A.ctx.organizationId;
  const lus = async () => (await allergenDishesUnchecked(org)).dishes[0]!.contains;
  nouvellePage();
  // Une carte de l'accueil lit les fiches, la fiche change, puis la carte des allergènes se calcule.
  await loadRecipeGraphUnchecked(A.ctx);
  await db.execute(sql`UPDATE recipes SET allergens = ARRAY['soja'] WHERE organization_id = ${org}`);
  await lus();
  nouvellePage();
  expect(await lus()).toEqual(["soja"]);
});

it("une lecture gardée ne reprend pas un réglage lu plus tôt par la page (CA10-14)", async () => {
  let reglage = "ancien";
  const lire = () => parAffichage(db, ["réglage d'essai"], async () => reglage);
  const gardee = new LectureGardee<{ reglage: string }>(() => 1);
  const calcul = () =>
    gardee.lire(
      "essai",
      async () => reglage,
      async () => ({ reglage: await lire() }),
    );
  nouvellePage();
  expect(await lire()).toBe("ancien");
  reglage = "nouveau";
  // Dans la même page, le réglage déjà lu ne bouge pas ; ce qui reste pour les autres pages est à jour.
  expect(await lire()).toBe("ancien");
  expect((await calcul()).reglage).toBe("nouveau");
  nouvellePage();
  expect((await calcul()).reglage).toBe("nouveau");
});
