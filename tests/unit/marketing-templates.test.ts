import { describe, expect, it } from "vitest";
import { CAMPAIGN_TEMPLATES, SEGMENTS, findTemplate, smsParts, suggestCampaigns } from "@/lib/marketing/rules";

describe("campagnes suggérées et SMS", () => {
  it("chaque modèle vise un segment existant et tient dans les limites", () => {
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(SEGMENTS.some((s) => s.code === t.segment)).toBe(true);
      expect(t.sms.length).toBeLessThanOrEqual(160);
      expect(t.body).toContain("{prénom}");
    }
    expect(findTemplate("inactifs")?.segment).toBe("inactifs");
    expect(findTemplate("inconnu")).toBeNull();
  });
  it("suggestions : seulement les publics non vides, le plus grand d'abord", () => {
    expect(suggestCampaigns({ inactifs: 2, anniversaire: 0, recompense: 5 }).map((x) => x.template.code)).toEqual([
      "recompense",
      "inactifs",
    ]);
    expect(suggestCampaigns({})).toEqual([]);
  });
  it("nombre de SMS", () => {
    expect(smsParts("")).toBe(0);
    expect(smsParts("a".repeat(160))).toBe(1);
    expect(smsParts("a".repeat(161))).toBe(2);
    expect(smsParts("é".repeat(160))).toBe(1);
    expect(smsParts("ê".repeat(71))).toBe(2);
    // € ^ { } [ ] ~ | \\ prennent deux places ; hors GSM, un emoji aussi.
    expect(smsParts("a".repeat(158) + "€")).toBe(1);
    expect(smsParts("a".repeat(159) + "€")).toBe(2);
    expect(smsParts("a".repeat(68) + "🎉")).toBe(1);
    expect(smsParts("a".repeat(69) + "🎉")).toBe(2);
  });
});
