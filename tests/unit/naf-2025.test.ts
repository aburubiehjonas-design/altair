import { describe, expect, it } from "vitest";
import { apeExample, apeInForce, commonApe, isNaf2025, isOutdatedApe } from "@/lib/structure/naf";
import { normalizeApe } from "@/lib/structure/identifiers";
import { parseCompanyFacts } from "@/lib/structure/company-facts";
import { parseDirectoryResponse } from "@/lib/structure/company-directory";

const EST = {
  siret: "55203253400646",
  code_postal: "75009",
  activite_principale: "56.10A",
  activite_principale_naf25: "56.11G",
};
const JSON_2 = { results: [{ siren: "552032534", siege: EST }] };

describe("codes APE de la NAF 2025 (1er janvier 2027)", () => {
  it("l'ancien code vaut jusqu'au 31 décembre, le nouveau dès le 1er janvier", () => {
    expect(apeInForce("56.10A", "56.11G", "2026-12-31")).toBe("56.10A");
    expect(apeInForce("56.10A", "56.11G", "2027-01-01")).toBe("56.11G");
    for (const read of [parseCompanyFacts, parseDirectoryResponse]) {
      expect(read(JSON_2, EST.siret, "2026-12-31")?.apeCode).toBe("56.10A");
      expect(read(JSON_2, EST.siret, "2027-01-01")?.apeCode).toBe("56.11G");
    }
  });

  it("nouveau code absent ou mal formé : jamais inventé", () => {
    expect(apeInForce("56.10C", null, "2027-01-02")).toBe("56.10C");
    expect(apeInForce("56.10C", "5611", "2027-01-02")).toBe("56.10C");
    expect(apeInForce(null, null, "2027-01-02")).toBeNull();
    // L'annuaire peut aussi finir par publier le nouveau code dans le champ habituel.
    expect(apeInForce("56.11J", null, "2027-01-02")).toBe("56.11J");
  });

  it("un ancien code n'est signalé qu'une fois la NAF 2025 en vigueur", () => {
    expect(isOutdatedApe("56.10A", "2026-12-31")).toBe(false);
    expect(isOutdatedApe("56.30Z", "2027-01-01")).toBe(true);
    expect(isOutdatedApe("56.30Y", "2027-01-01")).toBe(false);
    expect(isOutdatedApe(null, "2027-01-01")).toBe(false);
  });

  it("exemples et propositions suivent la nomenclature du jour", () => {
    expect(commonApe("2026-12-31").map((a) => a.code)).toContain(apeExample("2026-12-31"));
    expect(commonApe("2027-01-01").map((a) => a.code)).toContain(apeExample("2027-01-01"));
    expect(commonApe("2026-12-31").some((a) => isNaf2025(a.code))).toBe(false);
    for (const a of commonApe("2027-01-01")) {
      expect(isNaf2025(a.code)).toBe(true);
      expect(normalizeApe(a.code)).toBe(a.code);
    }
  });
});
