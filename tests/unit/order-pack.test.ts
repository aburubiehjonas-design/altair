import { describe, expect, it } from "vitest";
import { orderPack } from "@/lib/purchasing/pack-count";

const item = (p: Partial<Parameters<typeof orderPack>[0]> = {}) => ({
  name: "Vin de table",
  unit: "bouteille",
  packSize: null,
  packLabel: null,
  ...p,
});

describe("orderPack : une seule règle du colis (C03-001)", () => {
  it("offre du fournisseur, puis fiche, puis nom, puis à l'unité", () => {
    const fiche = item({ name: "Cola 6×1.5L", packSize: "24", packLabel: "Palette" });
    expect(orderPack(fiche, { packSize: "12", packLabel: "Carton" })).toEqual({ size: "12", label: "Carton" });
    expect(orderPack(fiche, { packSize: "12", packLabel: null })).toEqual({ size: "12", label: "Palette" });
    expect(orderPack(fiche, { packSize: null, packLabel: null })).toEqual({ size: "24", label: "Palette" });
    expect(orderPack(item({ packSize: "6" }))).toEqual({ size: "6", label: "Colis" });
    expect(orderPack(item({ name: "Cola 6×1.5L" }))).toEqual({ size: "6.0000", label: "Pack" });
    expect(orderPack(item())).toEqual({ size: null, label: null });
  });
  it("jamais de pack lu dans le nom d'un produit au poids", () => {
    expect(orderPack(item({ name: "Farine 10x1kg", unit: "kg" })).size).toBeNull();
  });
});
