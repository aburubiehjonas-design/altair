import { describe, expect, it } from "vitest";
import { cleNom } from "@/lib/format/sans-accent";
import { familyKey } from "@/lib/purchasing/product-images";
import { labelMatcher, labelSimilarity, normalizeLabel } from "@/lib/finance/document-match";
import { invoiceLineMatcher, linkKey, looksLikeProduct } from "@/lib/stock/invoice-line-pricing";
import { matchInventoryRows } from "@/lib/services/purchasing/inventory-import";

const produit = (id: string, name: string) => ({
  id,
  name,
  unit: "kg",
  packSize: null,
  aliases: [],
  references: [],
});

describe("Noms écrits dans un autre alphabet : jamais confondus entre eux (C03-197)", () => {
  it("la clé d'un nom garde toutes les lettres ; le français ne change pas", () => {
    expect(cleNom("豆腐")).toBe("豆腐");
    expect(cleNom("豆腐 500 g")).not.toBe(cleNom("面条 500 g"));
    expect([cleNom("  Crème  FRAÎCHE 30% "), cleNom("Œufs (x30)"), cleNom("Oeufs x30")]).toEqual([
      "creme fraiche 30%",
      "oeufs x30",
      "oeufs x30",
    ]);
    expect(normalizeLabel("Crème fraîche, 30 % n° 4")).toBe("creme fraiche 30 n 4");
    expect(cleNom("---")).toBe("");
  });

  it("catégories de produits : chacune sa clé, les clés déjà enregistrées ne changent pas", () => {
    expect(familyKey("海鲜")).not.toBe(familyKey("蔬菜"));
    expect(familyKey("海鲜")).toBeTruthy();
    expect([familyKey("Crèmerie & œufs"), familyKey("Sushi 寿司")]).toEqual(["cremerie oeufs", "sushi"]);
  });

  it("ressemblance : même nom = 1, noms différents = 0, et une sauce n'en est pas une autre", () => {
    expect(labelSimilarity("豆腐", "豆腐")).toBe(1);
    expect(labelSimilarity("豆腐", "面条")).toBe(0);
    expect(labelSimilarity("Sauce 辣", "Sauce 甜")).toBeLessThan(0.55);
    expect(labelMatcher([{ name: "面条" }, { name: "豆腐" }])("豆腐")!.item.name).toBe("豆腐");
  });

  it("inventaire importé : la quantité va au bon produit", () => {
    const items = [produit("nouilles", "面条"), produit("tofu", "豆腐")].map((p) => ({
      ...p,
      supplierRef: null,
      barcode: null,
    }));
    const row = (name: string) => ({ line: 2, ref: null, name, rawQuantity: "4", quantity: "4", unit: "kg" });
    const r = matchInventoryRows(
      [row("豆腐"), row("海带")] as unknown as Parameters<typeof matchInventoryRows>[0],
      items as unknown as Parameters<typeof matchInventoryRows>[1],
    );
    expect(r[0]!.itemId).toBe("tofu");
    expect(r[1]!.itemId ?? null).toBeNull();
  });

  it("ligne de facture : proposée, et une correspondance confirmée ne vaut que pour son libellé", () => {
    expect(looksLikeProduct("豆腐")).toBe(true);
    expect(looksLikeProduct("12 34")).toBe(false);
    expect(linkKey("Grossiste", "豆腐")).not.toBe(linkKey("Grossiste", "面条"));
    const find = invoiceLineMatcher([produit("tofu", "豆腐")], new Map());
    expect(find({ label: "豆腐" } as never, null)).toMatchObject({ kind: "lie", itemId: "tofu" });
  });
});
