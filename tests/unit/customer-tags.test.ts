import { describe, expect, it } from "vitest";
import { MAX_TAGS, mergeTags, normalizeTags, segmentTag, tagSegment } from "@/lib/customers/tags";
import { inSegment, isSegment, segmentLabel } from "@/lib/marketing/rules";

describe("étiquettes des fiches clients", () => {
  it("minuscules, espaces nettoyés, sans doublon, séparées par virgule, point-virgule ou ligne", () => {
    expect(normalizeTags(" Vin  nature, Entreprise ;vin nature\n#Famille,, ")).toEqual([
      "vin nature",
      "entreprise",
      "famille",
    ]);
    expect(normalizeTags(["Écoles", "écoles"])).toEqual(["écoles"]);
    expect(normalizeTags(null)).toEqual([]);
    expect(normalizeTags("#VIP #Famille")).toEqual(["vip", "famille"]);
    expect(normalizeTags("vip #famille")).toEqual(["vip", "famille"]);
    expect(normalizeTags("table #4")).toEqual(["table #4"]);
  });
  it("refuse une étiquette trop longue ou trop d'étiquettes", () => {
    expect(() => normalizeTags("x".repeat(31))).toThrow(/trop longue/);
    expect(() => normalizeTags(Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`))).toThrow(/au plus/);
  });
  it("fusion de deux fiches : union limitée à 10", () => {
    expect(mergeTags(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(
      mergeTags(
        Array.from({ length: 8 }, (_, i) => `a${i}`),
        ["x", "y", "z"],
      ),
    ).toHaveLength(MAX_TAGS);
  });
  it("segment de campagne par étiquette", () => {
    expect(tagSegment("vin nature")).toBe("tag:vin nature");
    expect(segmentTag("tag:vin nature")).toBe("vin nature");
    expect(segmentTag("vip")).toBeNull();
    expect(isSegment("tag:vin nature")).toBe(true);
    expect(isSegment("tag:")).toBe(false);
    expect(isSegment("inconnu")).toBe(false);
    expect(segmentLabel("tag:famille")).toBe("Clients avec l'étiquette « famille »");
    const base = { vip: false, birthday: null, visits: 0, firstVisit: null, lastVisit: null };
    expect(inSegment("tag:famille", { ...base, tags: ["famille"] }, "2026-11-29")).toBe(true);
    expect(inSegment("tag:famille", { ...base, tags: ["entreprise"] }, "2026-11-29")).toBe(false);
  });
});
