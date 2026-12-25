import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageHeader } from "@/components/ui/primitives";

describe("Phrase d'explication d'une page (C03-160)", () => {
  it("texte entier dans la page, coupé à deux lignes au téléphone seulement, bouton absent tant que rien n'est coupé", () => {
    const text = "Un produit à DLC dépassée ne doit pas être servi. ".repeat(6).trim();
    const html = renderToStaticMarkup(createElement(PageHeader, { title: "Dates limites", description: text }));
    expect(html).toContain(text);
    expect(html).toMatch(/data-page-desc="true"[^>]*line-clamp-2 sm:line-clamp-none/);
    expect(html).not.toContain("Lire la suite");
  });
  it("la règle de style générale ne recoupe pas le texte une fois déplié", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(
      "[data-page-desc][data-ouvert] { display: block; -webkit-line-clamp: none; overflow: visible; }",
    );
  });
  it("« Lire la suite » arrive après la mesure du texte, sans pousser la page vers le bas", () => {
    expect(readFileSync("src/components/ui/page-description.tsx", "utf8")).toContain("absolute bottom-0 right-0");
  });
  it("sans explication, rien de plus sous le titre", () => {
    expect(renderToStaticMarkup(createElement(PageHeader, { title: "Stock" }))).not.toContain("data-page-desc");
  });
});
