import { describe, expect, it } from "vitest";
import { codePostalSerre, formatPhone, normalizeEmailLikeDb, normalizePhoneLikeDb } from "@/lib/contact";

describe("coordonnées (v0.460)", () => {
  it("affiche un numéro français enregistré en +33 comme 06 12 34 56 78", () => {
    expect(formatPhone("+33612345678")).toBe("06 12 34 56 78");
    expect(formatPhone("+33123456789")).toBe("01 23 45 67 89");
  });
  it("laisse un numéro étranger ou inconnu tel quel", () => {
    expect(formatPhone("+442079460958")).toBe("+442079460958");
    expect(formatPhone("standard")).toBe("standard");
    expect(formatPhone(null)).toBe("");
  });
  it("normalise comme la base", () => {
    expect(normalizePhoneLikeDb("06 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhoneLikeDb("01.23.45.67.89")).toBe("+33123456789");
    expect(normalizePhoneLikeDb("+33 (0)6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhoneLikeDb("0044 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhoneLikeDb("  ")).toBeNull();
    expect(normalizeEmailLikeDb(" A@B.FR ")).toBe("a@b.fr");
  });
  it("range un code postal français tapé en deux groupes (C11-142)", () => {
    expect(codePostalSerre("75 011")).toBe("75011");
    expect(codePostalSerre("75\u00a0011")).toBe("75011");
    expect(codePostalSerre(" 20.090 ")).toBe("20090");
    expect(codePostalSerre("SW1A 1AA")).toBe("SW1A 1AA");
    expect(codePostalSerre("1234 AB")).toBe("1234 AB");
    expect(codePostalSerre(null)).toBeNull();
    expect(codePostalSerre("")).toBe("");
  });
});
