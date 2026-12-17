import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { DEMO_SLUG, DemoSeedRefused, assertDemoSeedAllowed, demoSeedTarget } from "@/lib/demo/seed-guard";
import { resetTestDatabase } from "./helpers";

const dev = { ALTAIR_ENV: "development", DATABASE_URL: "postgres://altair:x@localhost:5432/altair_test" };

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("seed de démonstration : base visée", () => {
  it("refuse la production avant même de lire la base", async () => {
    await expect(assertDemoSeedAllowed({ ALTAIR_ENV: "production" }, db)).rejects.toBeInstanceOf(DemoSeedRefused);
    await expect(
      assertDemoSeedAllowed({ ...dev, DATABASE_URL: "postgres://altair:x@db:5432/altair_prod" }, db),
    ).rejects.toThrow(/base de production/);
    expect(await db.select().from(schema.organizations)).toHaveLength(0);
  });

  it("base vide : création autorisée", async () => {
    expect(await assertDemoSeedAllowed(dev, db)).toBe("create");
  });

  it("refuse d'écrire dans une organisation réelle qui porterait l'adresse de la démonstration", async () => {
    const [org] = await db
      .insert(schema.organizations)
      .values({ name: "Restaurant réel (fictif pour le test)", slug: DEMO_SLUG })
      .returning();
    await expect(demoSeedTarget(db)).rejects.toThrow(/n'est pas une démonstration/);
    await expect(assertDemoSeedAllowed(dev, db)).rejects.toBeInstanceOf(DemoSeedRefused);
    await db.delete(schema.organizations).where(eq(schema.organizations.id, org!.id));
  });

  it("organisation de démonstration déjà là (is_demo) : rien à faire", async () => {
    await db.insert(schema.organizations).values({ name: "ALTAIR Démo", slug: DEMO_SLUG, isDemo: true });
    expect(await assertDemoSeedAllowed(dev, db)).toBe("exists");
  });
});
