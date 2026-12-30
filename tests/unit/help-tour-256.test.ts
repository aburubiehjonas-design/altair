import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_GUIDES, searchHelp } from "@/lib/help";

const cherche = (q: string) => searchHelp(q, HELP_GUIDES);
const premier = (q: string) => cherche(q).guides[0]?.slug;
const reponse = (q: string) => cherche(q).missing ?? "";

describe("tour 256 : horaires Facebook et publication recopiée", () => {
  it.each([
    ["changer les horaires sur facebook", "changer-les-horaires-sur-facebook"],
    ["facebook dit que je suis fermé", "changer-les-horaires-sur-facebook"],
    ["recopier une publication vers un autre restaurant", "recopier-une-publication"],
    ["même post pour mes deux restos", "recopier-une-publication"],
    ["j'ai changé de page facebook", "relier-google-et-les-reseaux"],
    ["changer les horaires sur google", "changer-ses-horaires-google"],
    ["publier sur instagram", "publier-sur-instagram"],
    ["changer mes horaires", "faire-le-planning"],
  ])("« %s » → %s", (q, slug) => expect(premier(q)).toBe(slug));

  it("le bouton cité par le guide est bien celui de la page", () => {
    const page = readFileSync("src/components/social/horaires-page.tsx", "utf8");
    expect(page).toMatch(/Comme \{premier\.nom\.toLowerCase\(\)\} toute la semaine/);
  });
});

describe("tour 256 : recettes communes et recherche dans le planning", () => {
  it.each([
    ["copier la carte vers un autre restaurant", /Rien à recopier/],
    ["mes recettes dans mon deuxième restaurant", /Rien à recopier/],
    ["trouver quelqu'un dans le planning", /Chercher un salarié/],
  ])("« %s »", (q, texte) => expect(JSON.stringify(reponse(q))).toMatch(texte));

  it.each([
    ["même photo du plat sur instagram pour mes deux restaurants", /Rien à recopier/],
    ["trouver un remplaçant pour le planning", /Chercher un salarié/],
  ])("pas de réponse à côté : « %s »", (q, non) => expect(JSON.stringify(reponse(q))).not.toMatch(non));
});
