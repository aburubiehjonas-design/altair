import { describe, expect, it } from "vitest";
import { isQuestion, namedPart, withoutPeriod } from "@/lib/search/phrase";

/** Audit 360° chantier 08, tour 19 : une phrase ne trouvait aucune fiche. */
describe("phrase tapée dans la recherche", () => {
  it.each([
    ["contrat Alex", "Alex", ["equipe"]],
    ["solde de congés de Alex", "Alex", ["equipe"]],
    ["facture boucherie", "boucherie", ["factures", "pennylane"]],
    ["prix du saumon", "saumon", ["produits", "fournisseurs"]],
    ["numéro du plombier", "plombier", ["annuaire", "fournisseurs", "equipe"]],
    ["ventes du 15 décembre", "15 décembre", []],
    ["combien j'ai vendu hier ?", "hier", []],
    ["facture Metro novembre", "Metro", ["factures", "pennylane"]],
    ["température frigo hier", "frigo", ["haccp"]],
    ["l'avis d'Élodie", "Élodie", ["avis"]],
    ["qui travaille aujourd'hui", "aujourd'hui", ["equipe"]],
    ["facture n° F-130", "F-130", ["factures", "pennylane"]],
    ["virement de 4883,39", "4883,39", ["operations", "pennylane"]],
    ["qui est en repos demain", "demain", ["equipe"]],
  ])("« %s » cherche « %s »", (q, name, families) => expect(namedPart(q)).toEqual({ name, families }));

  it("rien à retirer, ou rien qui reste : pas de seconde recherche", () => {
    expect(namedPart("saumon fumé")).toBeNull();
    expect(namedPart("mes factures")).toBeNull();
    expect(namedPart("qui travaille ce soir")).toBeNull();
    expect(namedPart("planning semaine prochaine")).toBeNull();
    expect(namedPart("prix a")).toBeNull();
    // « passe » n'est un moment qu'après « mois » ou « semaine » : on ne cherche pas « mot » tout seul.
    expect(namedPart("mot de passe")?.name).toBe("mot passe");
    expect(namedPart("ventes du mois passé")).toBeNull();
  });

  it("une question se reconnaît, un nom non", () => {
    expect(isQuestion("combien j'ai vendu hier")).toBe(true);
    expect(isQuestion("Quel est mon bénéfice ?")).toBe(true);
    expect(isQuestion("où est mon kbis")).toBe(true);
    expect(isQuestion("Quentin Martin")).toBe(false);
    expect(isQuestion("saumon fumé d'Écosse")).toBe(false);
    expect(isQuestion("?")).toBe(false);
  });

  it.each([
    ["congés août", "congés"],
    ["congés d'août", "congés"],
    ["avis de la semaine", "avis"],
    ["charges de décembre 2026", "charges"],
    ["tva du trimestre", "tva"],
    ["planning semaine 52", "planning"],
    ["avis d'hier", "avis"],
    ["décembre 2026", null],
    ["hier", null],
    ["mot de passe", null],
    ["cours de cuisine", null],
    ["ventes du mois passé", "ventes"],
    ["achats de la semaine en cours", "achats"],
    ["jour de l'an", null],
    ["saumon fumé", null],
  ])("« %s » sans sa période : %s", (q, short) => expect(withoutPeriod(q)).toBe(short));
});
