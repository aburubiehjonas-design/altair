import { describe, expect, it } from "vitest";
import { guidesFor, missingAnswer, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { emptyMeaning } from "@/lib/help/avant";
import { statesAsked } from "@/lib/help/etats";
import { helpEmergency, lifeAtRisk } from "@/lib/help/urgence";

const GERANT = guidesFor({ can: () => true, open: () => true });
const gerant = (q: string) => searchHelp(q, GERANT);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

describe("tour 222 : une urgence passe avant un mot de papier", () => {
  it.each([
    "est-ce que je risque quelque chose si un client fait un malaise",
    "un client s'étouffe il faut noter où",
    "mon cuisinier saigne, comment déclarer",
    "une personne ne respire plus, quel registre remplir",
  ])("« %s » : la consigne de secours", (q) => expect(lifeAtRisk(helpEmergency(q))).toBe(true));

  it.each([
    "risque de malaise",
    "en cas de malaise que faire",
    "un client a fait un malaise hier, comment déclarer",
    "afficher les consignes si un client s'étouffe",
    "mon collègue ne répond plus au téléphone, noter son absence",
  ])("« %s » : pas d'alarme", (q) => expect(helpEmergency(q)).toBeNull());
});

describe("tour 222 : une question sans le mot demande le mot", () => {
  it.each(["que veut dire « »", "ça veut dire quoi", "c'est quoi", "que veut dire ce mot"])("« %s »", (q) => {
    for (const hits of [gerant(q), salarie(q)]) {
      expect(hits.missing).toMatch(/^Écrivez aussi le mot/);
      expect(hits.guides).toEqual([]);
    }
  });

  it("l'exemple donné parle de l'écran de la personne, et il marche", () => {
    expect(salarie("c'est quoi").missing).toContain("en vérification");
    expect(salarie("que veut dire en vérification").states?.list).toHaveLength(1);
    expect(gerant("que veut dire sans commande sur ma facture").states?.list).toHaveLength(1);
  });

  it("un message ou une notification se recopie", () => {
    expect(gerant("que veut dire ce message").guides[0]?.slug).toBe("comprendre-un-message-derreur");
    expect(gerant("je comprends pas ce message").missing).toMatch(/mot pour mot/);
    expect(salarie("pourquoi j'ai reçu ce mail").missing).toMatch(/^Recopiez son titre/);
  });

  it.each(["c'est quoi une notification", "c'est quoi un avoir", "que veut dire hors plage", "c'est quoi cette page"])(
    "« %s » dit de quoi elle parle",
    (q) => expect(emptyMeaning(q)).toBeNull(),
  );
});

describe("tour 223 : les étiquettes courantes ont leur sens", () => {
  it.each([
    ["que veut dire payé sur une facture", ["Paiement d'une facture"]],
    ["que veut dire payée hors pennylane", ["Paiement d'une facture"]],
    ["mon inventaire est validé", ["Inventaire"]],
    ["ma commande est annulée", ["Commande fournisseur"]],
    ["mon kbis est marqué à vérifier", ["Papiers du restaurant"]],
  ])("« %s »", (q, where) => expect(gerant(q).states?.list.map((s) => s.where)).toEqual(where));

  it("l'accord ne compte pas : annulé ou annulée", () => {
    const where = (q: string) => gerant(q).states?.list.map((s) => s.where);
    expect(where("que veut dire annulé")).toEqual(where("que veut dire annulée"));
    expect(where("que veut dire annulé")!.length).toBeGreaterThan(3);
    expect(salarie("que veut dire refusé").states?.list).toHaveLength(2);
  });

  it.each([
    "facture affichée impayée alors que je l'ai payée",
    "mon employé est en pause",
    "la cuisson est en cours",
    "comment annuler une commande",
  ])("« %s » ne demande pas un sens", (q) => expect(statesAsked(q)).toBeNull());
});

describe("tour 223 : la recherche rapide répond comme l'aide", () => {
  it("une étiquette, une notification, un oui ou non", () => {
    expect(missingAnswer("que veut dire sans commande sur ma facture")).toMatch(
      /^« Sans commande » \(Contrôle des factures\) : /,
    );
    expect(missingAnswer("j'ai reçu écart à valider")).toMatch(/^« Écart à valider »/);
    expect(missingAnswer("que veut dire annulé")).toMatch(/change de sens selon la page/);
    expect(missingAnswer("si je supprime un salarié est ce que je perds ses papiers")).toMatch(/^Ses papiers/);
  });

  it.each(["planning", "fournisseur", "annulé", "brouillon", "que veut dire en attente", "facture", "Dupont"])(
    "« %s » reste une recherche",
    (q) => expect(missingAnswer(q)).toBeNull(),
  );
});
