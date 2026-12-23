import { describe, expect, it } from "vitest";
import { isMonthKey, ownKey, pageParam, param } from "@/lib/web/params";

describe("lecture sûre des paramètres d'adresse (tour 15)", () => {
  it("param : premier texte, sans caractère nul", () => {
    expect(param(undefined)).toBe("");
    expect(param(["a", "b"])).toBe("a");
    expect(param("2026-12\u0000")).toBe("2026-12");
  });
  it("ownKey : jamais une propriété héritée", () => {
    const PL = { compta: "Comptabilité" };
    expect(ownKey(PL, "compta")).toBe("compta");
    expect(ownKey(PL, "constructor")).toBeNull();
    expect(ownKey(PL, "__proto__")).toBeNull();
    expect(ownKey(PL, "")).toBeNull();
  });
  it("isMonthKey : années 1900 à 2199", () => {
    expect(isMonthKey("2026-12")).toBe(true);
    expect(isMonthKey("9999-12")).toBe(false);
    expect(isMonthKey("0000-01")).toBe(false);
    expect(isMonthKey("2026-13")).toBe(false);
  });
  it("pageParam : entier borné", () => {
    expect(pageParam("99999999999999999999")).toBe(10_000);
    expect(pageParam("-1")).toBe(1);
    expect(pageParam("abc")).toBe(1);
    expect(pageParam("3")).toBe(3);
  });
});
