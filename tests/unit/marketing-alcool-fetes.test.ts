import { describe, expect, it } from "vitest";
import { seasonalMoments, templateDraft, type PostFacts } from "@/lib/google-posts/rules";
import { houseDrinks, mentionsAlcohol } from "@/lib/marketing/alcohol";

const E = { name: "Le Fictif", city: "Paris", postalCode: "75011", style: "brasserie", today: "2026-12-20" };
const texte = (day: string, code: string) => {
  const moment = seasonalMoments(day).find((m) => m.code.startsWith(code))!;
  return templateDraft(
    { source: "saison", key: moment.code, moment } as PostFacts,
    {
      ...E,
      today: day,
      publishDay: day,
    } as never,
  ).summary;
};

describe("publications automatiques, tour 36", () => {
  it("reconnaît une boisson alcoolisée, pas un plat cuisiné avec (C04-217)", () => {
    for (const t of [
      "Pinte de bière blonde",
      "Verre de vin rouge",
      "Mojito maison",
      "#beaujolais nouveau",
      "Cocktail de la semaine",
      "Coupe de champagne",
    ])
      expect(mentionsAlcohol(t), t).toBe(true);
    for (const t of [
      "Coq au vin",
      "Moules au vin blanc",
      "Baba au rhum",
      "Poulet sauce champagne",
      "Cocktail sans alcool",
      "Bière blonde sans alcool",
      "Vinaigrette maison",
      "Magret de canard",
      "Ginger ale",
      "",
      null,
    ])
      expect(mentionsAlcohol(t), String(t)).toBe(false);
  });

  it("reconnaît le contexte, les cocktails, les marques et les appellations, sans retenir une ville (CA04-04)", () => {
    const missed = [
      "Un verre de rosé en terrasse",
      "Planche et pichet de rouge",
      "Apéro entre amis",
      "Bloody Mary du dimanche",
      "Côtes-du-Rhône au verre",
      "Get 27 givré",
      "La Guinness coule à flots",
      "Shot offert",
      "Mimosa au brunch",
      "Un ballon de Chablis",
      "Dégustation de crus",
      "Bordeaux 2019",
      "Place au beaujolais nouveau",
      "Coupe de bulles",
      "Un Chablis et des huîtres",
      "Notre Saint-Émilion arrive",
      "Une coupette pour fêter ça",
      "Verre de porto",
      "Un Puligny-Montrachet à la carte",
      "Côte-Rôtie 2019",
    ].filter((t) => !mentionsAlcohol(t));
    expect(missed).toEqual([]);
    const wrong = [
      "Cocktail de crevettes",
      "Nos virgin mojitos",
      "Œufs mimosa",
      "Crème brûlée à la vanille Bourbon",
      "Restaurant à Bordeaux",
      "Notre terrasse à Chinon",
      "Un verre d'eau",
      "Carafe d'eau offerte",
      "Côte de bœuf",
      "Magret rosé",
      "Poissons crus",
      "Boudin blanc",
      "Glace rhum raisin",
      "Tarte aux poires",
      "Coupe de glace",
      "Porto, notre voyage culinaire au Portugal",
      "Champagne-Ardenne : nos producteurs",
      "Melon au porto",
    ].filter((t) => mentionsAlcohol(t));
    expect(wrong).toEqual([]);
  });

  it("une boisson de la carte au nom maison est reconnue, pas un café ni un jus (CA04-04)", () => {
    const house = houseDrinks([
      "Le Fictif rouge passion",
      "Café crème",
      "Jus d'orange pressé",
      "Thé vert",
      "Eau pétillante",
    ]);
    expect(house).toEqual(["Le Fictif rouge passion"]);
    expect(mentionsAlcohol("Ce soir, LE FICTIF Rouge-Passion au bar", house)).toBe(true);
    expect(mentionsAlcohol("Ce soir, blanquette maison", house)).toBe(false);
  });

  it("aucun texte de l'année n'invente un plat, et seul le beaujolais parle d'alcool (C04-219)", () => {
    const seen = new Set<string>();
    for (let d = new Date("2027-01-01T12:00:00Z"); d < new Date("2028-01-01"); d = new Date(+d + 86_400_000)) {
      const day = d.toISOString().slice(0, 10);
      for (const moment of seasonalMoments(day)) {
        const code = moment.code.replace(/-\d{4}$/, "");
        const t = texte(day, code);
        seen.add(code);
        expect(t, `${day} ${code}`).not.toMatch(/galette|crêpe|fêtes de fin d'année, c'est aujourd'hui/i);
        expect(mentionsAlcohol(t), `${day} ${code}`).toBe(code === "beaujolais");
      }
    }
    expect(seen.size).toBe(12);
    expect(texte("2026-12-24", "fetes")).toMatch(/fêtes de fin d'année sont là !/);
    expect(texte("2026-11-19", "beaujolais")).toMatch(/L'abus d'alcool est dangereux pour la santé/);
  });
});
