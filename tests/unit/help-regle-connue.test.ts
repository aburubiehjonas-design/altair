import { describe, expect, it } from "vitest";
import { knownRule } from "@/lib/help/regle-connue";

/** Tour 147 : « je peux recongeler ? » ne donnait que des guides voisins, alors qu'IA.LTAIR connaît la règle. */
describe("aide : la règle demandée", () => {
  it.each([
    ["je peux recongeler", "ne se recongèle jamais"],
    ["dlc dépassée je peux servir", "Jetez-le"],
    ["combien de temps garder les factures", "10 ans"],
    ["le frigo a lâché cette nuit je jette quoi", "porte fermée"],
    ["le poisson est livré à 8 degrés", "2 °C"],
    ["eau gratuite obligatoire", "eau potable gratuite"],
    ["combien d'heures max par semaine", "48 h"],
    ["renouveler un cdd", "deux fois"],
    ["un salarié vomit en cuisine", "ne doit pas toucher"],
    ["un client demande le remboursement d'un acompte", "devis signé"],
    ["arrhes ou acompte", "devis signé"],
    ["quand est ce que je paye l'urssaf", "le 15 au plus tard"],
    // Tour 148 : les règles que IA.LTAIR n'avait pas.
    ["produit qui a dépassé sa date d'un jour", "À consommer jusqu'au"],
    // Service-Public, F32189, lu le 28/12/2026 : « porter des gants lors de la préparation ou du service ».
    ["les gants sont obligatoires", "Service-Public demande"],
    ["origine des viandes obligatoire", "volaille"],
    ["quand mettre le logo fait maison", "produits crus"],
    ["extincteur vérification", "3 ans"],
    ["un salarié peut travailler le dimanche", "jour normal"],
    ["mutuelle obligatoire", "moitié"],
    ["quel motif pour un cdd", "gréviste"],
    ["extra combien de jours", "60 jours"],
    ["embaucher un étranger", "2 jours ouvrables"],
    ["congés d'été qui décide", "1 mois avant"],
    ["habillage déshabillage payé", "tenue"],
  ])("« %s »", (q, part) => expect(knownRule(q)?.texte).toContain(part));

  it.each(["planning", "installer altair sur mon iphone", "imprimer le planning", "", "ajouter un salarié"])(
    "« %s » reste une question de guide",
    (q) => expect(knownRule(q)).toBeNull(),
  );

  it("un geste nommé : le guide d'abord, la règle ensuite", () => {
    expect(knownRule("corriger un inventaire validé")?.after).toBe(true);
    expect(knownRule("je peux recongeler")?.after).toBe(false);
  });

  it.each(["combien d'heures sup ce mois ci", "l'extincteur a été contrôlé"])(
    "« %s » : le guide passe avant la règle",
    (q) => expect(knownRule(q)?.after).toBe(true),
  );

  it("l'invitation à parler à IA.LTAIR est retirée, la règle reste", () => {
    const texte = knownRule("j'ai oublié de relever les températures hier")?.texte;
    expect(texte).toContain("N'inventez jamais");
    expect(texte).not.toMatch(/-moi/);
  });

  it("une réponse écrite pour une conversation n'est pas montrée", () => {
    expect(knownRule("client qui vient souvent")).toBeNull();
    expect(knownRule("renouveler ma carte d'identité")).toBeNull();
  });
});
