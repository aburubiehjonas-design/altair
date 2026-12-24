import { describe, expect, it } from "vitest";
import { OTHER_ITEM, summarize } from "@/lib/services/account/establishment-deletion";

// Chantier 5, tour 6 : le résumé avant suppression montrait des noms de tables anglais (« directory contacts »).
describe("résumé avant suppression", () => {
  it("regroupe les tables sans libellé sous « autres éléments enregistrés », jamais leur nom technique", () => {
    const s = summarize(
      new Map([
        ["employees", 2],
        ["future_directory_rows", 3],
        ["future_sheets", 1],
      ]),
    );
    const labels = s.groups.flatMap((g) => g.items.map((i) => i.label));
    expect(labels.some((l) => /_|directory|sheets/.test(l))).toBe(false);
    const other = s.groups.find((g) => g.key === "other")!;
    expect(other.items).toEqual([{ table: OTHER_ITEM, label: "autres éléments enregistrés", count: 4 }]);
    expect(s.total).toBe(6);
  });
});
