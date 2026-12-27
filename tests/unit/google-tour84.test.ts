import { describe, expect, it } from "vitest";
import { graveAnywhere } from "@/lib/reputation/grave-anywhere";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply, draftLanguage } from "@/lib/reputation/reply-safety";

/** Tour 84 : réponses relues une à une sur 92 avis inventés, jamais vus par les listes de mots. */
const held = (rating: number, text: string) =>
  checkAutoReply({ rating, text }, "Merci pour votre avis.", "Le Zinc").hold;
const feel = (rating: number, text: string) => reviewFeel(text, rating);

describe("ce que la réponse remercie ou regrette (C21-235)", () => {
  it("le retard du client n'est pas une attente à regretter", () => {
    expect(feel(5, "Accueil au top malgré notre retard d'une demi-heure.")).toEqual({
      praised: ["service"],
      regretted: [],
    });
    expect(feel(5, "On est arrivés en retard et le service a été adorable.").regretted).toEqual([]);
    expect(feel(4, "Les plats sont arrivés en retard.").regretted).toEqual(["attente"]);
  });
  it("« gâche » est un reproche, « rien n'a gâché » non", () => {
    expect(feel(4, "Le bruit de la rue gâche un peu la terrasse, sinon parfait.")).toEqual({
      praised: [],
      regretted: ["ambiance"],
    });
    expect(feel(5, "Rien n'a gâché ce repas délicieux.")).toEqual({ praised: ["cuisine"], regretted: [] });
  });
  it("« sans plus » n'est jamais remercié, le reste de la phrase oui", () => {
    expect(feel(4, "Cuisine correcte sans plus, joli cadre.").praised).toEqual(["ambiance"]);
  });
  it("« laissé sur ma faim » ne parle pas des portions, « trouver l'entrée » ne parle pas d'un plat", () => {
    expect(feel(4, "Seul le dessert m'a laissé sur ma faim.").regretted).toEqual(["cuisine"]);
    expect(feel(5, "On a mis du temps à trouver l'entrée mais quelle découverte !").praised).toEqual([]);
  });
  it("« à cause du service » regrette le service, pas la suite", () => {
    expect(feel(3, "3 étoiles seulement à cause du service, la cuisine vaut 5.").regretted).toEqual(["service"]);
    expect(feel(3, "Nice terrace, shame about the service.")).toEqual({
      praised: ["ambiance"],
      regretted: ["service"],
    });
  });
});

describe("faits graves (C21-236)", () => {
  it("client en fauteuil laissé dehors ou porté", () => {
    expect(graveAnywhere("Belle adresse. Pas d'accès pour mon fauteuil, on a dû me porter.")).toBe(true);
    expect(graveAnywhere("Great food. There is no wheelchair access at all.")).toBe(true);
    expect(held(5, "Restaurant accessible en fauteuil, équipe attentionnée avec ma mère.")).toEqual([]);
  });
  it("viande qui sentait mauvais", () => {
    expect(held(4, "Bon repas mais la viande sentait mauvais.").join()).toMatch(/hygiène/);
    expect(held(5, "Une cuisine qui sent bon la Provence.")).toEqual([]);
  });
});

describe("langue et mots courants (C21-237, C21-238)", () => {
  it("avis anglais très court : réponse en anglais", () => {
    for (const t of ["Small menu, big flavours.", "Hidden gem", "Five stars", "Must try!", "Yummy", "Super cute"])
      expect(draftLanguage(t, null, "fr").language, t).toBe("en");
    for (const t of ["Burger top", "Staff au top", "Menu midi correct", "Très cosy"])
      expect(draftLanguage(t, null, "fr").language, t).toBe("fr");
  });
  it("compliments ordinaires qui attendaient une relecture pour rien", () => {
    expect(held(5, "Une valeur sûre du quartier depuis 20 ans, on y va les yeux fermés.")).toEqual([]);
    expect(held(5, "Pas une fausse note, du début à la fin.")).toEqual([]);
    expect(held(5, "Le patron nous a offert le digestif, on reviendra avec les copains !")).toEqual([]);
  });
});
