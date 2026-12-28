import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateEstablishment } from "@/lib/services/account/structure";
import { approveGooglePost } from "@/lib/services/marketing/google-posts";
import { DISHES_GONE, noLongerTrue } from "@/lib/services/marketing/post-facts";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 112 : plat retiré de la carte ou restaurant renommé pendant qu'un texte attend d'être publié (C21-276). */
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string, carbonade: string, tarte: string;
const RC = schema.recipes,
  G = schema.googlePosts;
const PREPARE = new Date(Date.now() - 3_600_000);
const TEXTE = "❤️ Vos coups de cœur du moment au Bistrot :\n🍖 CARBONADE FLAMANDE\n🥧 Tarte au sucre\n\nÀ bientôt !";

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Carte changée", "owner", ["marketing"]);
  B = await makeTenant("Voisin", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Carte changée SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lille" })).id;
});
beforeEach(async () => {
  await db.delete(G);
  await db.delete(schema.salesProductRecipes);
  await db.delete(RC);
  await db.update(schema.establishments).set({ name: "Le Bistrot" });
  const base = { organizationId: A.org.id, createdBy: A.userId };
  const r = await db
    .insert(RC)
    .values([
      { ...base, name: "Carbonade de bœuf" },
      { ...base, name: "Tarte au sucre", course: "dessert" },
    ])
    .returning({ id: RC.id });
  carbonade = r[0]!.id;
  tarte = r[1]!.id;
  // Le nom cité est celui de la caisse, pas celui de la fiche technique.
  await db.insert(schema.salesProductRecipes).values({
    ...base,
    matchKey: "carbonade flamande",
    matchLabel: "Carbonade flamande",
    recipeId: carbonade,
    portionsPerSale: "1",
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const relire = (text = TEXTE, source = "meilleures_ventes") =>
  noLongerTrue(
    {
      organizationId: A.org.id,
      establishmentId: est,
      source,
      sourceKey: "semaine-2026-11-30",
      mediaIds: [],
      day: "2026-12-02",
      announced: { text, preparedOn: "2026-12-01" },
      written: { text, at: PREPARE },
    },
    db,
  );
const proposition = async (summary: string) =>
  (
    await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "meilleures_ventes",
        sourceKey: "semaine-2026-11-30",
        summary,
        generator: "modele",
        publicToken: "t112",
        status: "brouillon",
        scheduledFor: new Date(Date.now() + 86_400_000),
        createdAt: PREPARE,
      })
      .returning({ id: G.id })
  )[0]!.id;
const retirer = (id: string, archivedAt = new Date()) => db.update(RC).set({ archivedAt }).where(eq(RC.id, id));
const renommer = (name: string) => updateEstablishment(A.ctx, est, { name, city: "Lille" });

describe("Tour 112 : texte relu quand la carte ou le nom du restaurant a changé", () => {
  it("plat cité retiré de la carte, sous son nom de caisse ou de fiche : retenu", async () => {
    expect(await relire()).toBeNull();
    await retirer(carbonade);
    expect(await relire()).toBe(DISHES_GONE);
    // Plat enlevé du texte par la personne : plus rien à dire.
    expect(await relire("Vos coups de cœur : la tarte au sucre !")).toBeNull();
    await retirer(tarte);
    expect(await relire("Vos coups de cœur : la tarte au sucre !")).toBe(DISHES_GONE);
    // Un nom contenu dans un autre mot n'est pas une citation.
    expect(await relire("Vos coups de cœur : la tarte au sucrepain !")).toBeNull();
  });

  it("plat repris par une autre fiche, retirée bien avant, ou d'un autre restaurant : rien n'est retenu", async () => {
    await retirer(carbonade);
    await db.insert(RC).values({ organizationId: A.org.id, createdBy: A.userId, name: "Carbonade flamande" });
    expect(await relire()).toBeNull();
    await db.delete(RC).where(eq(RC.name, "Carbonade flamande"));
    await retirer(carbonade, new Date(PREPARE.getTime() - 86_400_000));
    expect(await relire()).toBeNull();
    await db.insert(RC).values({
      organizationId: B.org.id,
      createdBy: B.userId,
      name: "Carbonade flamande",
      archivedAt: new Date(),
    });
    expect(await relire()).toBeNull();
  });

  it("à la validation d'une proposition : la raison est dite, une seconde validation la garde", async () => {
    const id = await proposition(TEXTE);
    await retirer(carbonade);
    await expect(approveGooglePost(A.ctx, id)).rejects.toThrow(/plus à la carte.*validez de nouveau/);
    await approveGooglePost(A.ctx, id);
    const [after] = await db.select({ status: G.status }).from(G).where(eq(G.id, id));
    expect(after!.status).toBe("planifie");
  });

  it("restaurant renommé : dit aussi quand une personne valide", async () => {
    const id = await proposition("❤️ Vos coups de cœur du moment au Bistrot : la tarte au sucre !");
    await renommer("Chez Margot");
    await expect(approveGooglePost(A.ctx, id)).rejects.toThrow(/ancien nom du restaurant.*validez de nouveau/);
    await approveGooglePost(A.ctx, id);
  });
});
