import { describe, expect, it } from "vitest";
import { SAME_ORIGIN_FRAME, buildCsp } from "@/proxy";

describe("fichier d'une facture dans la page ALTAIR (v0.540)", () => {
  it("seul ce chemin peut être affiché dans un cadre, et seulement par ALTAIR", () => {
    expect(SAME_ORIGIN_FRAME.test("/finance/factures/0b9c3f0e-1d7a-4a4b-9a55-4a1f5c2f9001/fichier")).toBe(true);
    expect(SAME_ORIGIN_FRAME.test("/finance/factures/0b9c3f0e-1d7a-4a4b-9a55-4a1f5c2f9001")).toBe(false);
    expect(SAME_ORIGIN_FRAME.test("/achats/commandes/x/pdf")).toBe(false);
    expect(buildCsp("n", false)).toContain("frame-ancestors 'none'");
    expect(buildCsp("n", false, true)).toContain("frame-ancestors 'self'");
  });
});
