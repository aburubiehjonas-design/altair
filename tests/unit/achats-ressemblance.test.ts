import { describe, expect, it } from "vitest";
import { labelMatcher, labelSimilarity } from "@/lib/finance";
import { matchInventoryRows } from "@/lib/services/purchasing/inventory-import";

// Audit 360° Achats, tour 4 : rapprochement d'un gros fichier d'inventaire. Données fictives.
const WORDS = ["beurre", "doux", "crème", "entière", "tomate", "cœur", "bœuf", "AOP", "bio", "1kg", "saumon", "fumé"];
const name = (i: number) => [i, i * 5 + 1, i * 7 + 2].map((n) => WORDS[n % WORDS.length]).join(" ");

describe("Ressemblance de libellés sur une grande liste", () => {
  it("donne la même réponse que la comparaison un à un, premier de la liste en cas d'égalité", () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ name: `${name(i)} ${i % 9 ? "" : "extra"}` }));
    const closest = labelMatcher(items);
    for (let q = 0; q < 80; q++) {
      const wanted = `${name(q * 3 + 1)} ${q % 4 ? "" : "frais"}`;
      let best: (typeof items)[number] | null = null,
        score = 0;
      for (const it of items) {
        const s = labelSimilarity(it.name, wanted);
        if (s > score) {
          score = s;
          best = it;
        }
      }
      const got = closest(wanted);
      expect(got?.score ?? 0).toBeCloseTo(score, 12);
      expect(got?.item ?? null).toBe(best);
    }
    expect(closest("zzz")).toBeNull();
    expect(closest("")).toBeNull();
  });

  it("une première ligne illisible ne fait pas passer la suivante pour un doublon", () => {
    const row = { ref: null, category: null, price: null, name: "Tomate", rawQuantity: "2", quantity: "2" };
    const item = { id: "t", name: "Tomate", unit: "kg", packSize: null, supplierRef: null, barcode: null };
    const [a, b] = matchInventoryRows(
      [
        { ...row, line: 2, unit: "L" },
        { ...row, line: 3, unit: "kg" },
      ],
      [item],
    );
    expect([a!.status, b!.status]).toEqual(["unite_incompatible", "ok"]);
  });
});
