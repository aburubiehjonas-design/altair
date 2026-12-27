import { describe, expect, it } from "vitest";
import { priceImportMessage } from "@/lib/purchasing/price-import-message";

const base = { applied: 3, outdated: 0, strongIncreases: 0, vatSet: 0, created: 0, restored: 0 };

describe("bilan d'une mercuriale importée (C03-332)", () => {
  it("les prix plus anciens ne sont pas comptés comme mis à jour", () => {
    const m = priceImportMessage({ ...base, outdated: 2 }, "10");
    expect(m).toContain("1 prix mis à jour.");
    expect(m).toContain("2 prix plus anciens que le prix en cours : gardés dans l'historique");
  });
  it("tout est à jour : rien n'est dit des anciens prix", () => {
    const m = priceImportMessage({ ...base, created: 1, strongIncreases: 1 }, "10");
    expect(m).toContain("1 produit créé · 3 prix mis à jour, dont 1 hausse de plus de 10 %, TVA mise à jour.");
    expect(m).not.toContain("ancien");
  });
});
