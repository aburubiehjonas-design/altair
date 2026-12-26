import { describe, expect, it } from "vitest";
import { CAMPAIGN_TEMPLATES, campaignText, daysToBirthday, inSegment, personalize } from "@/lib/marketing/rules";

const base = { vip: false, birthday: null, visits: 0, firstVisit: null, lastVisit: null };
describe("règles des campagnes", () => {
  it("personnalisation {prénom}", () => {
    expect(personalize("Bonjour {prénom},", "Claire")).toBe("Bonjour Claire,");
    expect(personalize("Bonjour {prénom},", null)).toBe("Bonjour,");
    expect(personalize("{Prenom}, à bientôt", "  ")).toBe("À bientôt");
    // C04-124 : jamais d'objet qui commence par une virgule, ni de virgule doublée.
    expect(personalize("{prénom}, vous nous manquez", null)).toBe("Vous nous manquez");
    expect(personalize("{prénom} ! Votre table vous attend", null)).toBe("Votre table vous attend");
    expect(personalize("Bonjour.\n{prénom}, venez", null)).toBe("Bonjour.\nVenez");
    expect(personalize("Merci. {prénom}, venez", null)).toBe("Merci. Venez");
    expect(personalize("Bonjour, {prénom}, comment allez-vous ?", null)).toBe("Bonjour, comment allez-vous ?");
    expect(personalize("À très vite, {prénom}", null)).toBe("À très vite");
    expect(personalize("Et vous, {prénom} ?", null)).toBe("Et vous ?");
    expect(personalize("{prénom}", "$& Léa")).toBe("$& Léa");
    for (const t of CAMPAIGN_TEMPLATES)
      for (const x of [t.subject, t.body, t.sms]) {
        const v = personalize(x, null, "Le Bistrot");
        expect(v).toMatch(/^\p{Lu}/u);
        expect(v).not.toMatch(/\{|,,|^,| ,/);
      }
  });
  it("pied de page : établissement et lien de désabonnement", () => {
    const t = campaignText("Bonjour {prénom},\n\nNouvelle carte.\n", "Léa", {
      establishment: "Le Bistrot",
      unsubscribe: "https://x/desabonnement#jeton=abc",
    });
    expect(t.startsWith("Bonjour Léa,\n\nNouvelle carte.\n\n—\nLe Bistrot\n")).toBe(true);
    expect(t).toContain("Pour ne plus en recevoir : https://x/desabonnement#jeton=abc");
  });
  it("anniversaires (fin d'année, 29 février)", () => {
    expect(daysToBirthday("1990-12-10", "2026-11-28")).toBe(12);
    expect(daysToBirthday("1990-01-05", "2026-12-20")).toBe(16);
    expect(daysToBirthday("1990-11-27", "2026-11-28")).toBe(364);
    expect(daysToBirthday("1992-02-29", "2027-02-01")).toBe(27);
  });
  it("segments", () => {
    const today = "2026-11-28";
    expect(inSegment("accord", base, today)).toBe(true);
    expect(inSegment("vip", { ...base, vip: true }, today)).toBe(true);
    expect(inSegment("habitues", { ...base, visits: 3 }, today)).toBe(true);
    expect(inSegment("habitues", { ...base, visits: 2 }, today)).toBe(false);
    expect(inSegment("inactifs", { ...base, visits: 2, lastVisit: "2026-08-01" }, today)).toBe(true);
    expect(inSegment("inactifs", { ...base, visits: 2, lastVisit: "2026-10-01" }, today)).toBe(false);
    expect(inSegment("inactifs", base, today)).toBe(false);
    expect(inSegment("nouveaux", { ...base, visits: 1, firstVisit: "2026-11-01" }, today)).toBe(true);
    expect(inSegment("anniversaire", { ...base, birthday: "1985-12-20" }, today)).toBe(true);
    expect(inSegment("anniversaire", { ...base, birthday: "1985-02-20" }, today)).toBe(false);
    expect(inSegment("inconnu", base, today)).toBe(false);
  });
});
