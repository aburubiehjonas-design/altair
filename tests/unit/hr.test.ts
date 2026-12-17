import { describe, expect, it } from "vitest";
import { contractChains, isActiveOn, mask, normalizeIban, normalizeNir } from "@/lib/team/hr";

describe("référentiels RH", () => {
  it("NIR : clé de contrôle, Corse, format", () => {
    expect(normalizeNir("1 85 05 78 006 084 91")).toBe("185057800608491");
    expect(normalizeNir("185057800608436")).toBeNull(); // mauvaise clé
    expect(normalizeNir("2 90 02 2A 004 011 19")).toBe("290022A00401119");
    expect(normalizeNir("12345")).toBeNull();
  });
  it("IBAN : contrôle modulo 97", () => {
    expect(normalizeIban("FR76 3000 6000 0112 3456 7890 189")).toBe("FR7630006000011234567890189");
    expect(normalizeIban("FR76 3000 6000 0112 3456 7890 188")).toBeNull();
  });
  it("masque et contrat en cours", () => {
    expect(mask("FR7630006000011234567890189")).toMatch(/^•+0189$/);
    expect(isActiveOn({ startDate: "2026-01-01", endDate: null }, "2026-11-28")).toBe(true);
    expect(isActiveOn({ startDate: "2026-01-01", endDate: "2026-06-30" }, "2026-11-28")).toBe(false);
    expect(isActiveOn({ startDate: "2026-12-01", endDate: null }, "2026-11-28")).toBe(false);
  });
  it("regroupe les avenants enchaînés sous leur contrat initial", () => {
    const c = (id: string, amendsId: string | null, startDate: string) => ({ id, amendsId, startDate });
    const chains = contractChains([
      c("a2", "a1", "2026-09-01"),
      c("x", null, "2027-01-01"),
      c("root", null, "2026-01-05"),
      c("a1", "root", "2026-04-01"),
    ]);
    expect(chains.map((ch) => [ch.root.id, ch.versions.map((v) => v.id)])).toEqual([
      ["x", ["x"]],
      ["root", ["root", "a1", "a2"]],
    ]);
  });
});
