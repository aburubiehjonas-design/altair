import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { matchesSearch } from "@/lib/services/haccp/haccp-history";

describe("C01-128 : « boeuf » trouve « Bœuf » dans les recherches HACCP", () => {
  it("historique des registres", () => {
    expect(matchesSearch({ item: "Bœuf bourguignon", detail: "" }, "boeuf")).toBe(true);
    expect(matchesSearch({ item: "Oeufs mimosa", detail: "" }, "œufs")).toBe(true);
    expect(matchesSearch({ item: "Crème", detail: "lot 12" }, "poulet")).toBe(false);
  });
  it("mots dans un autre ordre, au pluriel ou avec un espace en trop (tour 113)", () => {
    const r = { item: "Saumon frais", detail: "Poissonnerie du Port, lot 12" };
    for (const q of ["frais saumon", "saumons", "saumon  frais", "port saumon"])
      expect(matchesSearch(r, q), q).toBe(true);
    expect(matchesSearch(r, "saumon fumé")).toBe(false);
    expect(matchesSearch({ item: "Rillettes", detail: "lot XA4512" }, "Lot A4512")).toBe(false);
  });
  it("allergènes, étiquettes et durées de conservation passent par la même règle", () => {
    for (const f of [
      "allergenes/team-allergens.tsx",
      "etiquettes/label-form.tsx",
      "etiquettes/conservation/page.tsx",
    ]) {
      const src = lirePage(`src/app/(app)/haccp/${f}`);
      expect(src, f).toContain("trouveMots(");
      expect(src, f).not.toContain('normalize("NFD")');
    }
  });
});
