import { describe, expect, it } from "vitest";
import { CAMPAIGN_TEMPLATES, greetingName, inSegment, personalize, smsParts } from "@/lib/marketing/rules";
import { reportLines, type MonthlyReport } from "@/lib/marketing/monthly-report";

describe("prénom écrit dans un message", () => {
  it("la casse tapée au comptoir est remise, la civilité retirée", () => {
    const cases: Record<string, string> = {
      MARIE: "Marie",
      marie: "Marie",
      "jean-paul": "Jean-Paul",
      "ÉLODIE ": "Élodie",
      "MARIE ET PAUL": "Marie et Paul",
      "Mme Claire": "Claire",
      "m. paul": "Paul",
      "Jean-Paul": "Jean-Paul",
      McKenzie: "McKenzie",
      Marc: "Marc",
      Mélanie: "Mélanie",
      JB: "JB",
      JO: "Jo",
      "李 娜": "李 娜",
    };
    for (const [typed, written] of Object.entries(cases)) expect(greetingName(typed), typed).toBe(written);
  });
  it("une initiale, un numéro ou « Client » n'est pas un prénom", () => {
    for (const x of ["M.", "Mme", "J.", "J.-P.", "x", "Client", "table 12", "a@b.fr", " ", null])
      expect(greetingName(x), String(x)).toBeNull();
    expect(personalize("{prénom}, vous nous manquez", "M.")).toBe("Vous nous manquez");
  });
  it("sans prénom après deux-points : ni « : , » ni majuscule", () => {
    expect(personalize("Soirée jazz : {prénom}, venez nombreux", null)).toBe("Soirée jazz : venez nombreux");
    expect(personalize("Bonjour {prénom} : la carte change", null)).toBe("Bonjour : la carte change");
  });
});

describe("modèles SMS", () => {
  it("disent quel restaurant écrit et tiennent en un seul SMS", () => {
    for (const t of CAMPAIGN_TEMPLATES)
      for (const name of ["Alexandrine", null]) {
        const sms = personalize(t.sms, name, "Le Bistrot des Amis");
        expect(sms, t.code).toContain("Le Bistrot des Amis");
        expect(sms).not.toMatch(/[{}]/);
        expect(smsParts(sms), sms).toBe(1);
      }
  });
  it("{restaurant} marche aussi dans l'objet, sans lire les $ d'un nom", () => {
    expect(personalize("{restaurant} rouvre, {prénom}", "Léa", "Chez $& Co")).toBe("Chez $& Co rouvre, Léa");
  });
});

it("« à faire revenir » : ni une table déjà réservée, ni une relance récente", () => {
  const c = { vip: false, birthday: null, visits: 2, firstVisit: "2026-01-05", lastVisit: "2026-02-01" };
  expect(inSegment("inactifs", c, "2026-09-01")).toBe(true);
  expect(inSegment("inactifs", { ...c, upcoming: true }, "2026-09-01")).toBe(false);
  expect(inSegment("inactifs", { ...c, solicited: ["inactifs"] }, "2026-09-01")).toBe(false);
  expect(inSegment("inactifs", { ...c, solicited: ["anniversaire"] }, "2026-09-01")).toBe(true);
  expect(inSegment("accord", { ...c, solicited: ["inactifs"] }, "2026-09-01")).toBe(true);
});

describe("rapport du mois", () => {
  const report = (reviews: Partial<NonNullable<MonthlyReport["reviews"]>>): MonthlyReport => ({
    establishment: "Le Bistrot",
    month: "2026-10",
    reviews: { count: 8, previous: 1, average: "4.5", replied: 6, low: 1, complete: true, ...reviews },
    fiche: { views: 12345, calls: 1200, directions: 80, website: 40, bookings: 3 },
    ficheMissing: false,
    social: null,
    customers: null,
  });
  const text = (r: Partial<NonNullable<MonthlyReport["reviews"]>>) =>
    reportLines(report(r))
      .flatMap((s) => s.lines)
      .join("\n")
      .replace(/[\u202f\u00a0]/g, " ");
  it("milliers espacés, et pas de « +700 % » pour quelques avis", () => {
    expect(text({})).toContain("Vues de la fiche : 12 345");
    expect(text({})).toContain("Appels : 1 200");
    expect(text({})).toContain("8 avis reçus (mois d'avant : 1)");
    expect(text({ count: 30, previous: 20 })).toContain("30 avis reçus (+50 % par rapport au mois d'avant, 20)");
    expect(text({ count: 20, previous: 20 })).toContain("20 avis reçus (comme le mois d'avant : 20)");
  });
  it("mois sans avis : une ligne, pas « 0 sur 0 » ni une note manquante", () => {
    const t = text({ count: 0, previous: 0, average: null, replied: 0, low: 0 });
    expect(t).toContain("0 avis reçu\n");
    expect(t).not.toMatch(/0 sur 0|Note moyenne|étoiles/);
  });
});
