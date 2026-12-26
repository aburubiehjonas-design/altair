import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAppFileRoute } from "@/lib/pwa/app-files";

/** Tour 107 de l'appli Commande : dans une appli de téléphone, `window.print()` ne fait rien du tout. */
describe("imprimer dans l'appli Commande", () => {
  const pages = globSync("src/app/(app)/{achats,stocks,menus,fournisseurs,ialtair}/**/*.tsx");

  it("aucun appel direct à l'impression du navigateur", () => {
    expect(pages.length).toBeGreaterThan(50);
    expect(pages.filter((f) => readFileSync(f, "utf8").includes("window.print("))).toEqual([]);
  });
  it("chaque bouton « Imprimer » donne un document à l'appli", () => {
    const mute = pages.filter((f) =>
      [...readFileSync(f, "utf8").matchAll(/<PrintButton\b([\s\S]{0,300})/g)].some(
        (m) => !/^[^<]*?\b(pdf|app)=/.test(m[1]!),
      ),
    );
    expect(mute).toEqual([]);
  });
  it("ces documents s'ouvrent hors de la vue web, pas les pages voisines", () => {
    for (const p of [
      "/menus/x/pdf",
      "/menus/x/fabrication/pdf?portions=4",
      "/menus/allergenes/pdf?e=1",
      "/menus/mise-en-place/pdf",
      "/achats/avoirs/x/pdf",
      "/ialtair/x/pdf?r=y",
    ])
      expect(isAppFileRoute(p)).toBe(true);
    for (const p of ["/menus/x", "/menus/x/fabrication", "/menus/allergenes", "/achats/avoirs/x"])
      expect(isAppFileRoute(p)).toBe(false);
  });
});
