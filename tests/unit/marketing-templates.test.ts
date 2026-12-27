import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_TEMPLATES,
  SEGMENTS,
  findTemplate,
  insertBeforeClosing,
  personalize,
  smsParts,
  suggestCampaigns,
  templateTexts,
} from "@/lib/marketing/rules";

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
  it("texte proposé : lien pour réserver, lien d'avis et téléphone quand ALTAIR les connaît", () => {
    const links = {
      booking: "https://altair.test/reserver/x$&/bouton/newsletter",
      review: "https://g.page/r/x/review",
      phone: "01 42 00 00 00",
    };
    for (const t of CAMPAIGN_TEMPLATES) {
      const full = templateTexts(t, links);
      expect(full.body, t.code).toContain(
        t.code === "nouveaux" ? `beaucoup : ${links.review}\n` : `en ligne : ${links.booking}\n`,
      );
      expect(full.body + full.sms).not.toMatch(/\{lien\}|par téléphone/);
      for (const name of ["Alexandrine", null])
        expect(smsParts(personalize(full.sms, name, "Le Bistrot des Amis")), t.code).toBe(1);
      // Rien de connu : le texte d'origine, mot pour mot.
      expect(templateTexts(t, {})).toEqual({ body: t.body, sms: t.sms });
    }
    expect(templateTexts(findTemplate("inactifs")!, { phone: links.phone }).body).toContain("ou au 01 42 00 00 00.");
  });
  it("le lien ajouté se place avant la formule de fin", () => {
    expect(insertBeforeClosing("Bonjour,\n\nJazz jeudi.\n\nÀ très vite,\nL'équipe", "Lien")).toBe(
      "Bonjour,\n\nJazz jeudi.\n\nLien\n\nÀ très vite,\nL'équipe",
    );
    expect(insertBeforeClosing("Jazz jeudi.\n", "Lien")).toBe("Jazz jeudi.\n\nLien");
    expect(insertBeforeClosing("", "Lien")).toBe("Lien");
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
