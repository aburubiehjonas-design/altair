import { afterAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ordreNom } from "@/lib/db/contient";
import { rangerParNom } from "@/lib/format/ordre";
import { countItems, listItems } from "@/lib/services/purchasing/stock";
import { makeTenant, resetTestDatabase } from "./helpers";

afterAll(async () => {
  await pool.end();
});

describe("ordre alphabétique lu dans la base (C11-164)", () => {
  it("accents et majuscules ignorés, nombres comptés, comme `rangerParNom`", async () => {
    const attendu = ["abricot", "Écrevisse", "Épicerie", "Frigo 2", "frigo 10", "Metro", "Œuf", "zeste", "Zoé"];
    const melange = ["Zoé", "Œuf", "frigo 10", "abricot", "Metro", "Épicerie", "zeste", "Frigo 2", "Écrevisse"];
    const r = await db.execute<{ n: string }>(
      sql`select v.n from unnest(array[${sql.join(
        melange.map((x) => sql`${x}::text`),
        sql`, `,
      )}]) as v(n) order by ${ordreNom(sql`v.n`)}`,
    );
    expect(r.rows.map((x) => x.n)).toEqual(attendu);
    expect(rangerParNom(melange, (x) => x)).toEqual(attendu);
  });

  // C10-180 : retirer les accents et compter les nombres dans la base prenait 45 ms pour 2 000 articles, sur chaque page.
  it("articles : même ordre, rangés sans calcul dans la base, archivés à part", async () => {
    await resetTestDatabase();
    const A = await makeTenant("Ordre");
    const noms = ["Zeste", "Œuf", "Vin 10 ans", "abricot", "Épicerie", "Vin 2 ans", "Pâte", "Metro"];
    await db
      .insert(schema.purchaseItems)
      .values([
        ...noms.map((name) => ({ organizationId: A.org.id, name, unit: "kg" as const, category: "food" as const })),
        {
          organizationId: A.org.id,
          name: "Ancien",
          unit: "kg" as const,
          category: "food" as const,
          archivedAt: new Date(),
        },
        { organizationId: A.org.id, name: "Zythum", unit: "L", category: "beverage" as const },
      ]);
    const lectures = vi.spyOn(Client.prototype, "query");
    const liste = await listItems(A.ctx);
    const textes = lectures.mock.calls.map(([q]) =>
      typeof q === "string" ? q : ((q as unknown as { text?: string })?.text ?? ""),
    );
    lectures.mockRestore();
    expect(liste.map((x) => x.name)).toEqual([
      "Zythum",
      "abricot",
      "Épicerie",
      "Metro",
      "Œuf",
      "Pâte",
      "Vin 2 ans",
      "Vin 10 ans",
      "Zeste",
    ]);
    expect(await countItems(A.ctx)).toBe(liste.length);
    expect(textes.some((x) => x.includes('"purchase_items"'))).toBe(true);
    expect(textes.join()).not.toContain("translate(");
  });
});
