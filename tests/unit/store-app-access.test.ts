import { describe, expect, it } from "vitest";
import { storeAppsForAccess } from "@/lib/pwa/store-apps";
import { hasPermission, type Permission } from "@/lib/auth/permissions";
import { premierePageAchats } from "@/lib/auth/droits-des-pages";
import { purchasingTabs } from "@/components/shell/tab-bar";

const codes = (can: (p: string) => boolean, employee: boolean) => storeAppsForAccess(can, employee).map((a) => a.code);

describe("storeAppsForAccess (AP2-07/AP2-09, v0.741)", () => {
  it("lecture seule sans fiche : pas PLANNING (avant : « aucune fiche salarié » sur chaque onglet)", () => {
    const can = (p: string) => hasPermission("viewer", p as never);
    expect(codes(can, false)).not.toContain("planning");
    expect(codes(can, true)).toContain("planning");
  });
  it("chaque appli suit son droit", () => {
    expect(codes((p) => p === "haccp.view", false)).toEqual(["haccp"]);
    expect(codes((p) => p === "clock.kiosk", false)).toEqual(["pointeuse"]);
    expect(codes((p) => p === "purchases.view", false)).toEqual(["commande"]);
    // Barman : stock du bar en lecture. L'appli COMMANDE lui répondait « pas dans votre accès » (CMD-378).
    expect(codes((p) => p === "stock.view", false)).toEqual(["commande"]);
    expect(codes((p) => p === "team.view", false)).toEqual(["planning"]);
    expect(codes(() => true, true)).toHaveLength(5);
  });
});

describe("première page du module Achats (CMD-378)", () => {
  const page = (...droits: Permission[]) => premierePageAchats({ role: "staff", permissions: new Set(droits) });
  it("chacun arrive sur une page qu'il peut ouvrir", () => {
    expect(page("purchases.view", "stock.view")).toBe("/achats/accueil");
    expect(page("purchases.view")).toBe("/achats/commandes");
    expect(page("stock.view")).toBe("/stocks/inventaires");
    expect(page("recipes.view")).toBe("/menus");
    // Aucun droit : l'accueil, qui explique le refus (jamais une boucle).
    expect(page()).toBe("/achats/accueil");
  });
});

describe("barre du module Achats (AP2-16, v0.741)", () => {
  it("téléphone : cinq cases avec « Plus », fiches dans le menu", () => {
    expect(purchasingTabs("/achats/accueil", { inventory: true, recipes: true })).toEqual([
      "/achats/catalogue",
      "/achats/receptions",
      "/achats/accueil",
      "/stocks/inventaires",
    ]);
  });
  it("tablette appairée (sans menu) : les fiches restent en bas", () => {
    expect(purchasingTabs("/achats/accueil", { inventory: true, recipes: true, tablet: true })).toContain("/menus");
    // Rôle « Finance » : il lit les achats sans le stock, « Commander » lui serait refusé (C08-081).
    expect(purchasingTabs("/achats/accueil", { inventory: false })?.[0]).toBe("/achats/commandes");
  });
});
