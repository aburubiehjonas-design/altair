import { describe, expect, it } from "vitest";
import { checkSetupToken, setupTokenConfigured, slugify } from "@/lib/services/account/setup";

const token = "x".repeat(40);
describe("Jeton d'installation", () => {
  it("désactivé si absent ou trop court", () => {
    expect(setupTokenConfigured({})).toBe(false);
    expect(setupTokenConfigured({ ALTAIR_SETUP_TOKEN: "court" })).toBe(false);
    expect(checkSetupToken("court", { ALTAIR_SETUP_TOKEN: "court" })).toBe(false);
  });
  it("accepte uniquement le jeton exact", () => {
    const env = { ALTAIR_SETUP_TOKEN: token };
    expect(setupTokenConfigured(env)).toBe(true);
    expect(checkSetupToken(token, env)).toBe(true);
    expect(checkSetupToken(token + "y", env)).toBe(false);
    expect(checkSetupToken("", env)).toBe(false);
  });
  it("slug sans accents", () => {
    expect(slugify("Groupe AJM — Soleil d'Or")).toBe("groupe-ajm-soleil-d-or");
  });
});
