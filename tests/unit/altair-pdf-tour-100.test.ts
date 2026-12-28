import { describe, expect, it } from "vitest";
import { bareText, dotted, normalizedWords } from "@/lib/pdf-engine/parse";

// Chantier 20, tour 100 : signes qu'un PDF montre et que Word, Excel ou un fichier texte ne montreraient pas.
describe("signes repris d'un PDF", () => {
  it("le tiret conditionnel montré par le PDF reste un tiret, un montant négatif aussi", () => {
    expect(dotted("pseudo\u00adscientifique \u00ad12,50")).toBe("pseudo-scientifique -12,50");
    expect(normalizedWords("pseudo\u00adscientifique")).toEqual(normalizedWords("pseudo-scientifique"));
  });
  it("lettres liées séparées", () => {
    expect(dotted("ofﬁce diﬀérent")).toBe("office différent");
  });
  it("texte sans ses polices : puces lisibles, signes de commande retirés, lignes et pages gardées", () => {
    expect(bareText("\uf0b7 Farine\u0003\n\uf0fc Lait\f\uf0a7 Œufs\u009b")).toBe("• Farine\n✓ Lait\f▪ Œufs");
  });
  it("les puces restent telles quelles dans Word, qui a leur police", () => {
    expect(dotted("\uf0b7 Farine")).toBe("\uf0b7 Farine");
  });
});
