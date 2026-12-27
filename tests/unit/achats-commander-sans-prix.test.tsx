import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { UnpricedItems } from "@/app/(app)/achats/catalogue/sans-prix";

vi.mock("next/navigation", () => ({ useSearchParams: () => null }));

const items = [
  ["a", "Beurre fumé"],
  ["b", "Truffe noire"],
] as const;
const html = (q: string, list: readonly (readonly [string, string])[] = items) =>
  renderToStaticMarkup(<UnpricedItems items={list} q={q} />);

it("les produits sans prix sont annoncés dans Commander, repliés, avec un lien vers leur fiche (C03-294)", () => {
  const all = html("");
  expect(all).toContain("2 produits sans prix, absents de la liste");
  expect(all).toContain('href="/stocks/produits/b"');
  expect(all).not.toMatch(/<details[^>]* open/);
});

it("la recherche retrouve le produit sans prix et l'explique, sans rien ajouter quand rien ne correspond", () => {
  const found = html("truf");
  expect(found).toContain("1 produit sans prix");
  expect(found).toContain("Truffe noire");
  expect(found).not.toContain("Beurre");
  expect(found).toMatch(/<details[^>]* open/);
  expect(html("saumon")).toBe("");
  expect(html("", [])).toBe("");
});

it("au-delà de trente, le reste est compté", () => {
  const many = Array.from({ length: 45 }, (_, i) => [`i${i}`, `Épice ${i}`] as const);
  expect(html("", many)).toContain("Et 15 autres");
});
