import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pageCommander } from "@/lib/auth/droits-des-pages";
import type { Permission } from "@/lib/auth/permissions";

const lire = (f: string) => readFileSync(`src/app/(app)/achats/${f}`, "utf8");

// Appli Commande, tour 130 : un compte en lecture seule voyait « Commander », « Finir la commande… » et un panier inutile.
describe("Achats en lecture seule : rien n'invite à une action refusée", () => {
  it("Réceptions ne propose « Commander » qu'à qui peut commander", () => {
    for (const f of ["receptions/page.tsx", "commandes/page.tsx"]) {
      expect(lire(f)).toContain("const commander = pageCommander(s.ctx);");
      expect(lire(f)).not.toContain('href="/achats/catalogue"');
    }
    const page = (...droits: Permission[]) => pageCommander({ role: "staff", permissions: new Set(droits) });
    expect(page("purchases.view", "stock.view")).toBeNull();
    expect(page("purchases.view", "purchases.manage", "stock.view")).toBe("/achats/catalogue");
    // Sans le stock, « Commander » est refusé et un bon resterait vide : aucun bouton (CMD-379).
    expect(page("purchases.view", "purchases.manage")).toBeNull();
  });
  it("l'accueil ne rappelle ni bon à transmettre ni brouillon à finir", () => {
    const s = lire("accueil/accueil-gestes.ts");
    expect(s).toContain("(canOrder ? transmit : [])");
    expect(s).toContain("const drafts = canOrder ? unfinished : [];");
  });
  it("le catalogue n'affiche ni onglets de commande ni panier", () => {
    const s = lire("catalogue/shop.tsx");
    expect(s).toMatch(/\{canManage && <OngletsCommande/);
    expect(s).toMatch(/\{canManage && \(\s*<CartAside/);
  });
});
