import { describe, expect, it } from "vitest";
import { isQuestion, namedPart, separateWords, withoutPeriod } from "@/lib/search/phrase";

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
    // C08-247 : demande dictée au téléphone.
    ["je cherche Hugo Garnier", "Hugo Garnier", []],
    ["donne-moi le téléphone de Hugo Garnier", "Hugo Garnier", ["annuaire", "fournisseurs", "equipe"]],
    ["affiche la fiche de Camille s'il te plaît", "Camille", []],
    ["peux-tu ouvrir le contrat de Camille", "Camille", ["equipe"]],
    // C08-248 : lu sur un papier.
    ["EAN 3017620422003", "3017620422003", ["produits"]],
    ["code barre 3017620422003", "3017620422003", ["produits"]],
    ["BL 4587", "4587", ["receptions", "commandes"]],
    ["total ttc 185,26 €", "185,26 €", ["factures", "pennylane", "operations"]],
    ["facture DEMO-F-110 du 14/12", "DEMO-F-110", ["factures", "pennylane"]],
    ["nouvelle commande boucherie", "boucherie", ["commandes", "receptions", "fournisseurs"]],
  ])("« %s » cherche « %s »", (q, name, families) => expect(namedPart(q)).toEqual({ name, families }));

  // C08-251 : le nom suffit, la période ou l'état écrits à côté ne sont pas dans la même colonne.
  it.each([
    ["facture boucherie 12/12", "boucherie"],
    ["facture boucherie du 12 décembre", "boucherie"],
    ["facture boucherie 2026", "boucherie"],
    ["congés Camille 2026", "Camille"],
    ["planning Camille lundi", "Camille"],
    ["factures impayées boucherie", "boucherie"],
    ["commande boucherie en attente", "boucherie"],
    ["température frigo 1 hier", "frigo 1"],
    ["ventes du 12 décembre 2026", "12 décembre 2026"],
    ["ventes de décembre 2026", "décembre 2026"],
  ])("« %s » cherche « %s »", (q, name) => expect(namedPart(q)?.name).toBe(name));

  // C08-258 : ni la quantité, ni la comparaison ne sont écrites dans la fiche.
  it.each([
    ["2 kg beurre", "beurre"],
    ["frigo 3°C", "frigo"],
    ["la facture boucherie la plus chère", "boucherie"],
  ])("« %s » cherche « %s »", (q, name) => expect(namedPart(q)?.name).toBe(name));
  it.each(["la facture la plus chère", "facture sans bon", "plus gros client"])("« %s » ne nomme aucune fiche", (q) =>
    expect(namedPart(q)).toBeNull(),
  );
  it("un IBAN ne se cherche pas groupe par groupe", () =>
    expect(separateWords("FR76 3000 6000 0112 3456 7890 189")).toEqual([]));

  // C08-252 : dernier recours, mot par mot.
  it.each([
    ["beurre crèmerie", ["beurre", "crèmerie"]],
    ["boucherie et crèmerie", ["boucherie", "crèmerie"]],
    ["facture cave 185,26", ["185,26", "cave"]],
    ["cave fictive 185,26 €", ["185,26€", "cave", "fictive"]],
    ["Camille", []],
    ["facture Camille", []],
    ["le la", []],
  ])("« %s » se cherche mot par mot : %j", (q, words) => expect(separateWords(q)).toEqual(words));

  it("rien à retirer, ou rien qui reste : pas de seconde recherche", () => {
    expect(namedPart("saumon fumé")).toBeNull();
    expect(namedPart("mes factures")).toBeNull();
    expect(namedPart("qui travaille ce soir")).toBeNull();
    expect(namedPart("planning semaine prochaine")).toBeNull();
    expect(namedPart("prix a")).toBeNull();
    expect(namedPart("ouvre le planning")).toBeNull();
    expect(namedPart("facture du 14/12")?.name).toBe("14/12");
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
