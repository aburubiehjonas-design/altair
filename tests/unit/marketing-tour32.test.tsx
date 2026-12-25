import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AppNotFound from "@/app/(app)/not-found";

describe("fiche disparue, une fois connecté (appli MARKETING, tour 32)", () => {
  const html = renderToStaticMarkup(<AppNotFound />);
  it("un titre, une explication et un chemin de retour, dans la page", () => {
    expect(html).toMatch(/<h1[^>]*>Page introuvable<\/h1>/);
    expect(html).toContain("supprimée ou déplacée");
    expect(html).toMatch(/<a[^>]*href="\/"/);
  });
  it("ni seconde zone principale, ni hauteur d'écran : le bouton passait sous la barre du bas", () => {
    expect(html).not.toMatch(/<main|nf-main|100dvh|min-h-screen/);
    // Celle du site, hors connexion, garde la sienne.
    expect(readFileSync("src/app/not-found.tsx", "utf8")).toContain("nf-main");
  });
});
