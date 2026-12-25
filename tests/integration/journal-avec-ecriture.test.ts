import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { revokeOtherSessions } from "@/lib/services/account/account";
import { createSession } from "@/lib/services/core/auth";
import { ensureDeviceUser } from "@/lib/services/haccp/haccp-access";
import { setProductArchived } from "@/lib/services/purchasing/products";
import { saveRecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import { setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 12, tour 30 (C12-107) : la base refuse la ligne de journal, le changement ne reste pas. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const meta = { ip: null, userAgent: null };

/** Le journal refuse tout pendant `geste`, comme une coupure juste après le changement. */
async function journalEnPanne(geste: () => Promise<unknown>) {
  await db.execute(
    sql`CREATE FUNCTION essai_refus() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'journal en panne'; END $$`,
  );
  await db.execute(
    sql`CREATE TRIGGER essai_refus BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION essai_refus()`,
  );
  try {
    await expect(geste()).rejects.toThrow(/audit_log/);
  } finally {
    await db.execute(sql`DROP TRIGGER essai_refus ON audit_log`);
    await db.execute(sql`DROP FUNCTION essai_refus()`);
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Trace");
  const [c] = await db
    .insert(schema.companies)
    .values({ organizationId: A.org.id, legalName: "Trace" })
    .returning({ id: schema.companies.id });
  const [e] = await db
    .insert(schema.establishments)
    .values({ organizationId: A.org.id, companyId: c!.id, name: "Trace" })
    .returning({ id: schema.establishments.id });
  est = e!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("journal en panne : le changement est annulé avec lui", () => {
  it("produit et recette archivés", async () => {
    const I = schema.purchaseItems,
      R = schema.recipes;
    const org = { organizationId: A.org.id };
    const [i] = await db
      .insert(I)
      .values({ ...org, name: "Citron", unit: "kg", category: "food" })
      .returning({ id: I.id });
    const [r] = await db
      .insert(R)
      .values({ ...org, name: "Tarte", createdBy: A.ctx.userId })
      .returning({ id: R.id });
    await journalEnPanne(() => setProductArchived(A.ctx, i!.id, true));
    await journalEnPanne(() => setRecipeArchived(A.ctx, r!.id, true));
    expect(await db.$count(I, sql`${I.id} = ${i!.id} AND ${I.archivedAt} IS NULL`)).toBe(1);
    expect(await db.$count(R, sql`${R.id} = ${r!.id} AND ${R.archivedAt} IS NULL`)).toBe(1);
  });

  it("catégorie de recettes", async () => {
    const C = schema.recipeCategories;
    await saveRecipeCategory(A.ctx, null, { name: "Première", icon: "pie" }); // pose les catégories de départ
    await journalEnPanne(() => saveRecipeCategory(A.ctx, null, { name: "Fictive", icon: "pie" }));
    expect(await db.$count(C, eq(C.name, "Fictive"))).toBe(0);
  });

  it("sessions fermées", async () => {
    const S = schema.sessions;
    await createSession(A.ctx.userId, meta);
    await createSession(A.ctx.userId, meta);
    const avant = await db.$count(S, eq(S.userId, A.ctx.userId));
    await journalEnPanne(() => revokeOtherSessions(A.ctx.userId, "aucune", meta));
    expect(await db.$count(S, eq(S.userId, A.ctx.userId))).toBe(avant);
  });

  it("compte d'une tablette HACCP : coupé en route, il est refait à l'appel suivant", async () => {
    const T = schema.tabletDevices;
    const [t] = await db
      .insert(T)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        name: "Cuisine",
        mode: "haccp",
        createdBy: A.ctx.userId,
      })
      .returning();
    await journalEnPanne(() => ensureDeviceUser(t!));
    const id = await ensureDeviceUser(t!);
    expect((await db.select({ u: T.serviceUserId }).from(T).where(eq(T.id, t!.id)))[0]!.u).toBe(id);
  });
});
