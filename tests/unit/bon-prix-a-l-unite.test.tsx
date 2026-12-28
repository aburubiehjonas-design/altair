import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { OrderLines } from "@/app/(app)/achats/commandes/editeur-lignes";

it("C03-379 : au téléphone, le prix d'un produit vendu au colis dit son unité", () => {
  const row = (name: string, unit: string, packSize: string | null) => ({
    itemId: name,
    name,
    unit,
    packSize,
    packLabel: packSize && "Carton",
    priceSource: "offre",
    incoming: "0",
    stock: null,
    status: "unknown",
    suggested: null,
  });
  const rows = [row("Coca", "bouteille", "24"), row("Beurre", "kg", null)];
  const o = { q: "", shown: rows, drawn: rows, close: false, values: {}, set: () => {}, lineHt: () => null };
  const html = renderToStaticMarkup(<OrderLines o={o as never} />).replace(/<!-- -->/g, "");
  expect(html).toContain("€/bouteille");
  expect(html).toContain("€/kg");
});
