import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchesSearch } from "@/lib/services/haccp/haccp-history";

describe("C01-128 : « boeuf » trouve « Bœuf » dans les recherches HACCP", () => {
  it("historique des registres", () => {
    expect(matchesSearch({ item: "Bœuf bourguignon", detail: "" }, "boeuf")).toBe(true);
    expect(matchesSearch({ item: "Oeufs mimosa", detail: "" }, "œufs")).toBe(true);
    expect(matchesSearch({ item: "Crème", detail: "lot 12" }, "poulet")).toBe(false);
  });
  it("allergènes, étiquettes et durées de conservation passent par la même règle", () => {
    for (const f of [
      "allergenes/team-allergens.tsx",
      "etiquettes/label-form.tsx",
      "etiquettes/conservation/page.tsx",
    ]) {
      const src = readFileSync(`src/app/(app)/haccp/${f}`, "utf8");
      expect(src, f).toContain("sansAccent(");
      expect(src, f).not.toContain('normalize("NFD")');
    }
  });
});
