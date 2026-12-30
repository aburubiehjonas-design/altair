import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 260 : une personne enfermée au froid, dite sans le mot « enfermé ». */
describe("tour 260 : une personne qui ne peut plus sortir", () => {
  it.each([
    "la porte de la chambre froide est fermée sur moi",
    "la porte du congélateur s'est refermée sur lui",
    "la porte s'est fermée derrière moi dans la chambre froide",
    "je peux plus sortir du frigo",
    "je n'arrive pas à sortir de la chambre froide",
    "quelqu'un est resté dans la chambre froide",
    "je suis coincé dans le frigo",
    "coincé dans la réserve",
    "je suis bloquée dans les toilettes",
    "la poignée de la chambre froide ne marche plus et je suis dedans",
    "on entend taper dans la chambre froide",
    "quelqu'un tape à la porte de la chambre froide",
  ])("« %s » : le 18 ou le 112", (q) => {
    expect(helpEmergency(q)?.title).toBe("Une personne enfermée");
    expect(helpEmergency(q)?.numbers).toEqual(expect.arrayContaining(["18", "112"]));
  });

  it.each([
    "la porte de la chambre froide ferme mal",
    "la chambre froide est fermée à clé",
    "la porte du restaurant s'est refermée derrière moi",
    "je suis coincé dans les bouchons",
    "comment sortir un produit de la chambre froide",
    "je n'arrive pas à sortir le bac du congélateur",
    "une bouteille est coincée dans le congélateur",
    "le tiroir est bloqué dans le frigo",
    "le plat est resté dans le frigo toute la nuit",
    "j'ai fermé la réserve derrière moi",
    "quelqu'un tape à la porte des toilettes",
    "le stock est bloqué dans la réserve",
  ])("« %s » : aucune urgence", (q) => expect(helpEmergency(q)).toBeNull());

  it("enfermé dans le restaurant, ou dehors", () => {
    expect(salarie("je suis enfermé dans le resto")).toMatch(/issue de secours/);
    expect(salarie("je suis enfermé dehors")).toMatch(/forcer la porte/);
  });
});

describe("tour 260 : qui demande le mot de passe", () => {
  it.each([
    ["le wifi demande mon mot de passe", /ne connaît pas le mot de passe du wifi/],
    ["la tablette demande mon mot de passe", /code créé dans ALTAIR/],
    ["altair me demande mon mot de passe", /page de connexion/],
    ["j'ai reçu un mail altair qui demande mon mot de passe", /arnaque/],
    ["mon chef demande mon mot de passe", /Ne le donnez à personne/],
  ])("« %s »", (q, texte) => expect(salarie(q)).toMatch(texte));
});

describe("tour 260 : gobelets jetables", () => {
  it.each(["gobelets en plastique autorisés ?", "je peux encore utiliser des gobelets en carton"])("« %s »", (q) =>
    expect(gerant(q)).toMatch(/1er janvier 2030/),
  );
  it("commander des gobelets reste une commande", () => expect(gerant("commander des gobelets")).not.toMatch(/2030/));
});
