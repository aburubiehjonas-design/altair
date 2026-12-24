import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/haccp/etiquettes/actions", () => ({ saveShelfLifeAction: vi.fn() }));
import { ShelfList, type ShelfRowData } from "@/app/(app)/haccp/etiquettes/conservation/shelf-row";

const lignes = (n: number): ShelfRowData[] => Array.from({ length: n }, (_, i) => [`p${i}`, `Produit ${i}`, null]);
const html = (n: number) =>
  renderToStaticMarkup(createElement(ShelfList, { target: "item", rows: lignes(n), canManage: false }));

describe("durées de conservation : listes repliées au téléphone et sur tablette (tour 9)", () => {
  it("annonce combien de lignes restent à afficher", () => {
    expect(html(900)).toContain("Afficher les 880 suivantes");
    expect(html(21)).toContain("Afficher la suivante");
  });
  it("une liste courte n'a pas de bouton", () => {
    expect(html(20)).not.toContain("Afficher");
  });
  it("la page n'envoie que les 40 premières lignes", () => {
    expect(html(900).match(/<li/g)).toHaveLength(40);
  });
});
