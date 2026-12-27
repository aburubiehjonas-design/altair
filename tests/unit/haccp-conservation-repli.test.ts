import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/haccp/etiquettes/actions", () => ({ saveShelfLifeAction: vi.fn() }));
import { ShelfList, type ShelfRowData } from "@/app/(app)/haccp/etiquettes/conservation/shelf-row";

const lignes = (n: number): ShelfRowData[] => Array.from({ length: n }, (_, i) => [`p${i}`, `Produit ${i}`, null]);
const html = (n: number) =>
  renderToStaticMarkup(createElement(ShelfList, { target: "item", rows: lignes(n), canManage: false }));

describe("durées de conservation : listes repliées partout (tour 9, C10-110)", () => {
  it("annonce combien de lignes restent à afficher", () => {
    expect(html(900)).toContain("Afficher les 100 suivantes");
    expect(html(90)).toContain("Afficher les 70 suivantes");
    expect(html(21)).toContain("Afficher la suivante");
  });
  it("une liste courte n'a pas de bouton", () => {
    expect(html(20)).not.toContain("Afficher");
  });
  it("la page n'envoie que les 20 premières lignes", () => {
    expect(html(900).match(/<li/g)).toHaveLength(20);
  });
  it("l'ordinateur n'écrit pas non plus toutes les lignes d'avance (C10-110)", () => {
    const src = readFileSync("src/app/(app)/haccp/etiquettes/conservation/shelf-row.tsx", "utf8");
    expect(src).not.toMatch(/matchMedia|setTimeout/);
    expect(html(900)).not.toMatch(/min-\[1200px\]:hidden/);
  });
});
