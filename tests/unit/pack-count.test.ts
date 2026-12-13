import { describe, expect, it } from "vitest";
import { packCountFromName } from "@/lib/purchasing/pack-count";

describe("packCountFromName (v0.417)", () => {
  it("lit le colis après le x", () => {
    expect(packCountFromName("Eau gazeuse 50clx20")).toBe(20);
    expect(packCountFromName("Œufs x 30")).toBe(30);
    expect(packCountFromName("Colis X24")).toBe(24);
    expect(packCountFromName("x20")).toBe(20);
    expect(packCountFromName("Caisse de 20")).toBe(20);
    expect(packCountFromName("Bouteille de 75 cl")).toBeNull();
  });
  it("lit le colis avant le x quand une contenance suit", () => {
    expect(packCountFromName("Coca-Cola 6x33cl")).toBe(6);
    expect(packCountFromName("Bière 12 x 25 cl")).toBe(12);
  });
  it("ne devine rien sans colis", () => {
    expect(packCountFromName("Eau plate 1L")).toBeNull();
    expect(packCountFromName("Beurre doux 250g")).toBeNull();
    expect(packCountFromName("Xérès")).toBeNull();
    expect(packCountFromName(null, undefined, "")).toBeNull();
  });
  it("prend le premier nom qui contient un colis", () => {
    expect(packCountFromName("Eau gazeuse", "San Pellegrino 50cl x16")).toBe(16);
  });
});
