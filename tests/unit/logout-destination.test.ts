import { describe, expect, it } from "vitest";
import { logoutDestination } from "@/lib/auth/return-path";

describe("Page après la déconnexion (v0.309)", () => {
  it("dans le navigateur : la page d'accueil publique, quel que soit le module", () => {
    expect(logoutDestination(null, false)).toBe("/");
    expect(logoutDestination("/haccp", false)).toBe("/");
    expect(logoutDestination("/achats/accueil", false)).toBe("/");
  });
  it("dans une application installée : la connexion du module, qui y ramène", () => {
    expect(logoutDestination("/haccp", true)).toBe("/login?suite=%2Fhaccp&quitte=1");
    expect(logoutDestination(null, true)).toBe("/login");
  });
  it("Mon espace salarié garde toujours sa propre connexion", () => {
    expect(logoutDestination("/mon-planning", false)).toBe("/login?suite=%2Fmon-planning&quitte=1");
    expect(logoutDestination("/mon-planning", true)).toBe("/login?suite=%2Fmon-planning&quitte=1");
  });
});
