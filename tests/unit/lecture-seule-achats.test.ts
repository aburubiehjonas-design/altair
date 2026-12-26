import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(`src/app/(app)/achats/${f}`, "utf8");

// Appli Commande, tour 130 : un compte en lecture seule voyait « Commander », « Finir la commande… » et un panier inutile.
describe("Achats en lecture seule : rien n'invite à une action refusée", () => {
  it("Réceptions ne propose « Commander » qu'à qui peut commander", () => {
    expect(lire("receptions/page.tsx")).toMatch(
      /const canOrder = hasPermission\(s\.ctx, "purchases\.manage"\) && hasPermission\(s\.ctx, "stock\.view"\)/,
    );
  });
  it("l'accueil ne rappelle ni bon à transmettre ni brouillon à finir", () => {
    const s = lire("accueil/accueil-gestes.ts");
    expect(s).toContain("(canOrder ? transmit : [])");
    expect(s).toContain("const drafts = canOrder ? unfinished : [];");
  });
  it("le catalogue n'affiche ni onglets de commande ni panier", () => {
    const s = lire("catalogue/shop.tsx");
    expect(s).toMatch(/\{canManage && \(\s*<nav\s+aria-label="Commande"/);
    expect(s).toMatch(/\{canManage && \(\s*<CartAside/);
  });
});
