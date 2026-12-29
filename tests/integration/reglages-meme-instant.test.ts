import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { setDishTarget } from "@/lib/services/compliance/dish-quality";
import { saveXhsSettings } from "@/lib/services/marketing/xiaohongshu";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * C07-261 : la fiche était lue dans la transaction, mais sans verrou. Ici, un collègue a enregistré et sa transaction n'est pas
 * encore validée : le second enregistrement doit l'attendre avant de lire, sinon il remet l'ancienne valeur.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MemeInstant");
  const companyId = (await createCompany(A.ctx, { legalName: "Une SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Paris" })).id;
});
afterAll(() => pool.end());

/** `collegue` écrit et garde sa transaction ouverte, `moi` part, puis la transaction du collègue se valide. */
async function enMemeTemps(
  collegue: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<unknown>,
  moi: () => Promise<unknown>,
) {
  let suite: Promise<unknown> = Promise.resolve();
  await db.transaction(async (tx) => {
    await collegue(tx);
    suite = moi();
    suite.catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
  });
  await suite;
}

describe("deux enregistrements au même instant (C07-261)", () => {
  it("fiche qualité d'un plat : le poids du collègue reste", async () => {
    const [r] = await db
      .insert(schema.recipes)
      .values({
        organizationId: A.org.id,
        name: "Plat du même instant",
        createdBy: A.userId,
        course: "plat",
        portionWeightG: 200,
      })
      .returning();
    await enMemeTemps(
      (tx) => tx.update(schema.recipes).set({ portionWeightG: 250 }).where(eq(schema.recipes.id, r!.id)),
      () =>
        setDishTarget(
          A.ctx,
          { recipeId: r!.id, portionWeightG: "200", tolerancePct: "10", platingStandard: "" },
          db,
          new Set(["portionWeightG", "platingStandard"]),
        ),
    );
    const [x] = await db.select().from(schema.recipes).where(eq(schema.recipes.id, r!.id));
    expect([x!.portionWeightG, x!.qualityTolerancePct]).toEqual([250, 10]);
  });

  it("Xiaohongshu : le jour ajouté par le collègue reste, même à la toute première fois", async () => {
    const F = schema.xiaohongshuProfiles;
    await enMemeTemps(
      (tx) => tx.insert(F).values({ establishmentId: est, organizationId: A.org.id, autoWeekdays: [1, 3] }),
      () => saveXhsSettings(A.ctx, est, {}, new Date(), db, { weekdays: [1, 5], time: "12:00", changedWeekdays: [5] }),
    );
    const [x] = await db.select().from(F).where(eq(F.establishmentId, est));
    expect(x!.autoWeekdays).toContain(3);
    expect(x!.autoWeekdays).toContain(5);
  });
});
