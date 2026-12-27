import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type FC, type PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { PHONE_MORE_STEP, PhoneMore } from "@/components/ui/phone-more";

/** Appli HACCP, tours 2 et 3 : un an de registres reste lisible et rapide au téléphone et sur la tablette. */
const css = ["src/app/globals.css", "src/app/(app)/haccp/haccp.css"].map((f) => readFileSync(f, "utf8")).join("\n");
const dir = "src/app/(app)/haccp";
// Pages et morceaux de pages (« equipe.tsx ») : un tableau rangé à part reste vérifié.
const pages = readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, src: readFileSync(join(dir, f), "utf8") }));

const more = (count: number, props = {}) =>
  renderToStaticMarkup(
    createElement(PhoneMore as FC<PropsWithChildren<{ count: number }>>, { count, ...props }, createElement("ul")),
  );

describe("PhoneMore", () => {
  it("replie au-delà du pas et dit combien de lignes restent", () => {
    expect(more(PHONE_MORE_STEP)).not.toContain("Afficher");
    expect(more(PHONE_MORE_STEP + 1)).toContain("Afficher la suivante");
    expect(more(PHONE_MORE_STEP + 330)).toContain("Afficher les 330 suivantes");
  });

  it("le bouton reste visible aussi loin que le repli : 640 px, ou 1200 px pour un registre de tablette", () => {
    expect(more(50)).toContain("sm:hidden");
    const tablet = more(50, { tablet: true });
    expect(tablet).toContain("data-more-tablet");
    expect(tablet).toContain("min-[1200px]:hidden");
    expect(tablet).not.toContain("sm:hidden");
    expect(css).toMatch(/max-width: 1199\.98px\) \{\s*\[data-phone-more="closed"\]\[data-more-tablet\]/);
  });

  it("la ligne dont l'annulation est ouverte n'est jamais coupée par le dessin différé", () => {
    expect(css).toMatch(/\[data-more-tablet\] ul > li:has\(details\[open\]\) \{\s*content-visibility: visible/);
  });
});

describe("Tableaux HACCP en cartes au téléphone", () => {
  const withCards = pages.filter((p) => p.src.includes("data-cartes"));

  it("chaque page en cartes nomme ses valeurs", () => {
    expect(withCards.length).toBeGreaterThanOrEqual(12);
    for (const p of withCards) expect(p.src, p.f).toContain("data-label=");
  });

  it("les gros boutons HACCP gardent leur hauteur au doigt (icône d'onglet coupée avant le tour 3)", () => {
    for (const c of ["min-h-12", "min-h-14", "min-h-16"])
      expect(css).toContain(`[data-haccp] :is(button, a, summary).${c}:not([class*="sm:min-h"])`);
  });

  it("aucun champ de fichier du navigateur ne déborde dans une liste de contrôle", () => {
    const src = lirePage(join(dir, "checklists/fill-form.tsx"));
    expect(src).toContain("absolute inset-0 h-full w-full cursor-pointer opacity-0");
    expect(src).toContain("sans les photos");
  });

  it("aucune colonne sans titre : le lecteur d'écran annonçait une colonne vide", () => {
    for (const p of pages) expect(p.src, p.f).not.toMatch(/<th(\s[^>]*)?>\s*<\/th>|<th\s*\/>/);
  });
});
