import { describe, expect, it } from "vitest";
import { switchBack } from "@/lib/web/switch-back";
import { pathHidden, viewOf } from "@/lib/modules/packs";

describe("retour après changement de restaurant", () => {
  it("garde la rubrique, jamais un identifiant, une adresse externe ou la console", () => {
    expect(switchBack("/planning")).toBe("/planning");
    expect(switchBack("/haccp/temperatures")).toBe("/haccp/temperatures");
    expect(switchBack("/equipe/3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/contrat")).toBe("/equipe");
    expect(switchBack("/achats/commandes/123")).toBe("/achats/commandes");
    expect(switchBack("/plateforme/abc")).toBe("/");
    expect(switchBack("https://exemple.fr")).toBe("/");
    expect(switchBack("//exemple.fr")).toBe("/");
    expect(switchBack(null)).toBe("/");
    expect(switchBack("/planning?e=1")).toBe("/");
  });
});

describe("assistance du super-administrateur (pôles retirés, v0.523)", () => {
  it("voit le compte du client entier, Administration comprise", () => {
    const view = viewOf({ modulePacks: ["rh"] });
    expect(pathHidden("/administration", view)).toBe(false);
    expect(pathHidden("/planning", view)).toBe(false);
  });
});
