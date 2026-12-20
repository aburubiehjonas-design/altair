import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { purchaseItems } from "@/lib/db/schema";
import { anyUuid } from "@/lib/db/uuid-list";

const dialect = new PgDialect();
const ids = Array.from({ length: 900 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);

describe("anyUuid (v0.666, page Commander)", () => {
  it("envoie la liste en une seule valeur liée, quelle que soit sa taille", () => {
    const q = dialect.sqlToQuery(anyUuid(purchaseItems.id, ids));
    expect(q.sql).toBe('"purchase_items"."id" = ANY($1::uuid[])');
    expect(q.params).toHaveLength(1);
    expect(q.params[0]).toBe(`{${ids.join(",")}}`);
  });
  it("une liste vide ne garde aucune ligne", () => {
    expect(dialect.sqlToQuery(anyUuid(purchaseItems.id, [])).params).toEqual(["{}"]);
  });
  it("refuse une valeur qui n'est pas un identifiant", () => {
    expect(() => anyUuid(purchaseItems.id, ["a,b"])).toThrow();
    expect(() => anyUuid(purchaseItems.id, ["x' OR 1=1 --"])).toThrow();
  });
});
