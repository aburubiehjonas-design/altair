import { describe, expect, it } from "vitest";
import { comptesRanges } from "@/lib/platform/comptes-ranges";
import { securityWatch } from "@/lib/services/platform/security-overview";

describe("Fiche d'un client avec beaucoup de comptes (C14-198)", () => {
  it("la direction d'abord, les comptes fermés à la fin, sinon l'ordre d'inscription", () => {
    const m = (id: string, role: string, disabled = false) => ({ id, role, disabled });
    const liste = [m("a", "viewer"), m("b", "owner", true), m("c", "manager"), m("d", "viewer"), m("e", "owner")];
    expect(comptesRanges(liste).map((x) => x.id)).toEqual(["e", "c", "a", "d", "b"]);
  });
});

describe("Sécurité, « À regarder » (C14-199)", () => {
  it("un événement rare alerte dès qu'il dépasse son seuil, même s'il est fréquent", () => {
    expect(securityWatch(1, 0, 0)).toBe(true);
    expect(securityWatch(5, 0, 5)).toBe(true);
    expect(securityWatch(3, 3, 0)).toBe(false);
  });
  it("un événement courant n'alerte qu'au double de l'habitude", () => {
    expect(securityWatch(400, 50, 380)).toBe(false);
    expect(securityWatch(400, 50, 150)).toBe(true);
    expect(securityWatch(40, 50, 0)).toBe(false);
  });
});
