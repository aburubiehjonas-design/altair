import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 249 : questions de tous les jours sans réponse, ou avec une réponse à côté. */
describe("tour 249 : questions du responsable", () => {
  it.each([
    ["un client est parti avec sa bouteille non finie", /emporter/],
    ["je peux ouvrir le 1er mai", /payé double/],
    ["mon apprenti va à l'école quand", /calendrier/],
    ["je veux mettre des tables sur le trottoir", /mairie/],
    ["un client a trouvé un cafard dans son assiette", /reprenez l'assiette/],
    ["un client a trouvé un cheveu", /reprenez l'assiette/],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it("« j'ai trouvé un cafard » ne parle plus de l'assiette d'un client", () =>
    expect(gerant("j'ai trouvé un cafard")).not.toMatch(/reprenez l'assiette/));
});

describe("tour 249 : questions du salarié", () => {
  it.each([
    ["on me force à travailler dimanche", /autre jour/],
    ["je peux boire un verre pendant le service", /alcools forts/],
    ["je peux boire de l'eau", /eau fraîche/],
    ["je pars à la retraite", /info-retraite/],
    ["je dors dans le métro j'ai plus de logement", /115/],
    ["mon chef a refusé mon arrêt maladie", /ne peut pas refuser/],
    ["on me demande de nettoyer les toilettes", /gants/],
    ["mon collègue sent mauvais", /seul à seul/],
    ["je veux arrêter mon contrat pendant l'essai", /48 heures/],
  ])("« %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it("« mon salaire est arrivé en retard » ne parle plus d'une retenue", () =>
    expect(salarie("mon salaire est arrivé en retard")).toMatch(/une fois par mois/));
});

describe("tour 250 : relecture de la PR 3044, les réponses justes le restent", () => {
  it.each([
    ["on me paye pas mes heures de dimanche", /fiche de paie/, /droit d'ouvrir/],
    ["je suis payé quand dimanche", /^/, /droit d'ouvrir/],
    ["mon chef a refusé mon congé après mon arrêt maladie", /^/, /arrêt signé par un médecin/],
    ["je bois trop, j'ai un problème d'alcool", /^/, /Demandez d'abord/],
  ])("salarié : « %s »", (q, yes, no) => {
    expect(salarie(q)).toMatch(yes);
    expect(salarie(q)).not.toMatch(no);
  });
  it("« le gaz sent » ne parle pas du prix de l'énergie", () =>
    expect(gerant("le gaz sent, c'est trop cher à réparer")).not.toMatch(/comparateur/));
});
