/** Audit 360°, chantier 21 Google, tour 54 : textes des actualités préparés sans IA. */
import { describe, expect, it } from "vitest";
import {
  nextTemplateTurn,
  seasonalMoments,
  templateDraft,
  type EstablishmentInfo,
  type PostFacts,
} from "@/lib/google-posts/rules";

const E: EstablishmentInfo = { name: "Le Patio", city: "Lyon", today: "2027-02-08", style: "brasserie" };
const moment = seasonalMoments("2027-02-08").find((m) => m.code.startsWith("saint-valentin"))!;
const FACTS: PostFacts[] = [
  { source: "menu_du_jour", key: "a", day: "2027-02-08", dishes: ["Burger"], offers: [], visualId: null },
  { source: "evenement", key: "b", title: "Soirée jazz", when: "vendredi", description: null, visualId: null },
  { source: "horaires", key: "c", day: "2027-02-12", closed: true },
  { source: "horaires", key: "d", day: "2027-02-12", closed: false, service: "Midi" },
  { source: "meilleures_ventes", key: "e", items: ["Burger", "Frites"] },
  { source: "saison", key: moment.code, moment },
  { source: "avis", key: "f", rating: 5, excerpt: "Très bon accueil" },
  { source: "photo", key: "g", title: "Burger maison", mediaId: "m" },
  { source: "photo", key: "h", title: "Terrasse", mediaId: "m" },
  { source: "photo", key: "i", title: null, mediaId: "m" },
];

describe("« Régénérer le texte » sans IA", () => {
  it("donne toujours un autre texte que celui affiché, pour chaque source", () => {
    for (const f of FACTS) {
      let shown = templateDraft(f, E).summary;
      for (let i = 0; i < 4; i++) {
        const other = templateDraft(f, E, nextTemplateTurn(f, E, shown)).summary;
        expect(other, `${f.source} ${f.key}`).not.toBe(shown);
        shown = other;
      }
      // Texte corrigé à la main : retour au premier texte.
      expect(nextTemplateTurn(f, E, "Mon texte à moi.")).toBe(0);
    }
  });
});

describe("restauration rapide", () => {
  it("n'invite jamais à réserver une table ; une brasserie, si", () => {
    for (const f of FACTS)
      for (let t = 0; t < 12; t++)
        expect(templateDraft(f, { ...E, style: "fast_food" }, t).summary, `${f.key} ${t}`).not.toMatch(
          /réserv|garde une table|undefined/i,
        );
    expect(templateDraft(FACTS[5]!, E).summary).toMatch(/Réservez dès maintenant votre table/);
  });
});
