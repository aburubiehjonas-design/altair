import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CartLine, CatalogItem, Supplier } from "@/app/(app)/achats/catalogue/commun";
import { useConseils, useGroupes } from "@/app/(app)/achats/catalogue/panier-groupes";

const supplier = (id: string, unit: "eur" | "bouteille", min: string) =>
  ({ id, name: id, franco: { unit, min }, delivery: "2026-12-29", fee: null }) as unknown as Supplier;
const item = (itemId: string, suppliers: string[]) =>
  ({
    itemId,
    name: itemId,
    unit: "bouteille",
    netQuantity: "75",
    netUnit: "cl",
    offers: suppliers.map((supplierId) => ({ supplierId, unitPriceHt: "5", packSize: null, packLabel: null })),
  }) as unknown as CatalogItem;

/** Fournisseurs proposés pour déplacer le vin du fournisseur sous son minimum. */
function moves(bottles: string): string[] {
  let to: string[] = [];
  const suppliers = [supplier("A", "eur", "100"), supplier("B", "bouteille", "12")];
  const items = [item("Vin", ["A", "B"]), item("Eau", ["B"])];
  const cart = [
    { itemId: "Vin", supplierId: "A", amount: "2" },
    { itemId: "Eau", supplierId: "B", amount: bottles },
  ] as CartLine[];
  function Probe() {
    const groups = useGroupes(cart, new Map(items.map((i) => [i.itemId, i])), new Map(suppliers.map((s) => [s.id, s])));
    const { advice } = useConseils(groups, suppliers, {});
    to = advice.flatMap((a) => a.moves.map((m) => m.to));
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return to;
}

describe("Panier : atteindre un minimum en déplaçant un produit (C03-361)", () => {
  it("jamais vers un fournisseur dont le minimum en bouteilles n'est pas atteint", () => {
    expect(moves("3")).toEqual([]);
    expect(moves("12")).toEqual(["B"]);
  });
});
