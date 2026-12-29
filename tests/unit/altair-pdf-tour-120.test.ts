import { describe, expect, it } from "vitest";
import { safeZipName } from "@/lib/files/zip";
import { stem } from "@/lib/pdf-engine/names";

describe("nom d'un fichier produit (tour 120)", () => {
  it.each([
    ["Re\u0301servation e\u0301te\u0301.pdf", "Réservation été"],
    ["facture\u202Efdp.exe.pdf", "facturefdp.exe"],
    ["ligne\ncoupée.pdf", "ligne coupée"],
    ["..pdf", "document"],
    [".pdf", "document"],
    ["  espaces  .pdf", "espaces"],
    ["Facture n° 12.2026.PDF", "Facture n° 12.2026"],
  ])("%j", (name, expected) => expect(stem(name)).toBe(expected));

  it("coupé entre deux signes, 80 signes et 180 octets au plus", () => {
    for (const long of ["🍕".repeat(60), `a${"🍕".repeat(60)}`, "发票".repeat(90), "x".repeat(5000)]) {
      const s = stem(`${long}.pdf`);
      expect(() => encodeURIComponent(s)).not.toThrow();
      expect(s.length).toBeLessThanOrEqual(80);
      expect(Buffer.byteLength(s)).toBeLessThanOrEqual(180);
      expect(s.length).toBeGreaterThan(20);
    }
  });
  it("archive : un émoji coupé ne reste pas à moitié, l'extension est gardée", () => {
    const n = safeZipName([`a${"🍕".repeat(90)}.txt`], new Set());
    expect(() => encodeURIComponent(n)).not.toThrow();
    expect(n).toMatch(/\.txt$/);
  });
});
