import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { sealPlainHealthData } from "@/lib/db/sealed-text-backfill";
import { isSealedText, openText, sealText, UNREADABLE_TEXT } from "@/lib/db/sealed-text";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit sécurité tour 1 (K-703) : les allergies des clients (donnée de santé) sont chiffrées au repos. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
});
afterAll(async () => {
  await pool.end();
});

const raw = async (id: string) =>
  (await db.execute<{ v: string | null }>(sql`SELECT allergies AS v FROM customers WHERE id = ${id}`)).rows[0]!.v;

describe("allergies chiffrées en base", () => {
  it("écrites scellées, relues en clair par l'application", async () => {
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.ctx.organizationId, lastName: "Martin", allergies: "Arachides" })
      .returning();
    expect(c!.allergies).toBe("Arachides");
    const stored = await raw(c!.id);
    expect(stored).not.toContain("Arachides");
    expect(isSealedText(stored!)).toBe(true);
    const [again] = await db.select().from(schema.customers).where(eq(schema.customers.id, c!.id));
    expect(again!.allergies).toBe("Arachides");
    // Le filtre « a des allergies » de la liste des clients marche toujours sur la valeur scellée.
    const n = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM customers WHERE coalesce(allergies, '') <> '' AND id = ${c!.id}`,
    );
    expect(n.rows[0]!.n).toBe(1);
  });

  it("une valeur ancienne en clair se lit, puis est scellée par le passage de nuit", async () => {
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.ctx.organizationId, lastName: "Durand" })
      .returning();
    await db.execute(sql`UPDATE customers SET allergies = 'Gluten' WHERE id = ${c!.id}`);
    const [before] = await db.select().from(schema.customers).where(eq(schema.customers.id, c!.id));
    expect(before!.allergies).toBe("Gluten");
    expect(await sealPlainHealthData(db)).toBeGreaterThanOrEqual(1);
    expect(isSealedText((await raw(c!.id))!)).toBe(true);
    const [after] = await db.select().from(schema.customers).where(eq(schema.customers.id, c!.id));
    expect(after!.allergies).toBe("Gluten");
    expect(await sealPlainHealthData(db)).toBe(0);
  });

  it("sans clé en production, l'écriture est refusée ; un texte scellé illisible ne casse pas la page", () => {
    const key = process.env.ALTAIR_ENCRYPTION_KEY;
    delete process.env.ALTAIR_ENCRYPTION_KEY;
    try {
      expect(() => sealText("Lait", { NODE_ENV: "production" })).toThrow(/protection des données de santé est arrêtée/);
      expect(sealText("Lait", { NODE_ENV: "development" })).toBe("Lait");
    } finally {
      process.env.ALTAIR_ENCRYPTION_KEY = key;
    }
    expect(openText("v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA")).toBe(UNREADABLE_TEXT);
  });
});
