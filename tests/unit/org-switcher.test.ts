import { describe, expect, it } from "vitest";
import { switchBack } from "@/lib/web/switch-back";
import { assistanceModules, clientInScope } from "@/lib/services/platform/platform";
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

describe("périmètre d'un membre de pôle", () => {
  const rh = { admin: false, poles: ["rh" as const], clients: null };
  it("clients de son module ; sélection respectée", () => {
    expect(clientInScope(rh, ["rh", "haccp"], "o1")).toBe(true);
    expect(clientInScope(rh, ["haccp"], "o1")).toBe(false);
    expect(clientInScope({ ...rh, clients: ["o2"] }, ["rh"], "o1")).toBe(false);
    expect(clientInScope({ admin: true, poles: [], clients: ["o2"] }, [], "o1")).toBe(true);
  });
  it("en assistance : ses modules seulement, sans l'Administration du client", () => {
    expect(assistanceModules(rh, ["rh", "haccp", "achats"])).toEqual(["rh"]);
    const view = viewOf({ modulePacks: ["rh"], assistanceRestricted: true });
    expect(pathHidden("/administration", view)).toBe(true);
    expect(pathHidden("/haccp", view)).toBe(true);
    expect(pathHidden("/planning", view)).toBe(false);
    expect(pathHidden("/administration", viewOf({ modulePacks: ["rh"] }))).toBe(false);
  });
});
