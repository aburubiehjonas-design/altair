import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { knownRule } from "@/lib/help/regle-connue";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

/** Relevé en rejouant les 5 328 phrases connues des guides : la réponse affichée en tête parlait d'autre chose. */
describe("aide : la réponse en tête ne répond plus à côté (tour 174)", () => {
  it.each([
    ["produit périmé à la poubelle", "declarer-une-perte"],
    ["la caméra ne lit pas le code", "compter-en-scannant"],
    ["entretien annuel de la clim", "prevoir-lentretien-dun-equipement"],
    ["une personne ne veut plus de sms", "noter-un-refus-de-messages"],
    ["est-ce que je peux payer les salaires", "suivre-la-tresorerie"],
    ["la recette d'hier soir", "demander-un-chiffre"],
    ["justificatif pour note de frais", "faire-une-facture-client"],
    ["on m'a piqué la tablette", "deconnecter-un-appareil-perdu"],
    ["qui fait quoi", "creer-les-fiches-de-poste"],
    ["qui a travaillé le mois dernier", "voir-la-feuille-de-presence"],
  ])("« %s » → %s", (q, slug) => {
    const hits = searchHelp(q, gerant);
    expect(hits.missing).toBeNull();
    expect(hits.guides.slice(0, 3).map((g) => g.slug)).toContain(slug);
  });
  it.each([
    ["où jeter les poubelles", "biodéchets"],
    ["mettre des caméras", "préfecture"],
    ["faire l'entretien annuel", "ne se font pas"],
    ["payer les salaires", "depuis votre banque"],
    ["la recette d'un dessert", "ne donne pas de recettes"],
  ])("« %s » garde sa réponse", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));

  it.each([
    "la table ne vient plus",
    "repos compensateur",
    "un huissier réclame une partie du salaire",
    "coupure internet pendant le service",
    "enlever les commentaires d'un pdf",
    "qui s'occupe de cet avis",
    "je paie plus de gaz qu'avant",
    "fin de pause oubliée",
  ])("« %s » : aucune règle voisine", (q) => expect(knownRule(q)).toBeNull());
  it.each([
    ["un salarié ne vient plus", "Un salarié absent sans nouvelles"],
    ["un salarié a perdu sa carte vitale", "Une carte Vitale perdue"],
    ["il n'y a plus de gaz en cuisine", "Plus de gaz en cuisine"],
  ])("« %s » garde sa règle", (q, titre) => expect(knownRule(q)?.titre).toBe(titre));

  it("un vol n'est pas une blessure", () => {
    expect(helpEmergency("on m'a piqué la tablette")).toBeNull();
    expect(helpEmergency("une guêpe a piqué un client à la gorge")).not.toBeNull();
  });
});

describe("aide d'un salarié : rien de ce qui s'adresse à l'employeur (tour 174)", () => {
  it.each(["payer mon loyer avant la paie", "donner mon certificat de grossesse", "pointer ma pause"])(
    "« %s » : des guides",
    (q) => {
      expect(salarie(q).missing).toBeNull();
      expect(salarie(q).guides.length).toBeGreaterThan(0);
    },
  );
  it("aucune réponse écrite pour l'employeur", () => {
    expect(
      SALARIE_ANSWERS.filter((a) => a.gerant || /votre cabinet|contre-visite|Elle est protégée/.test(a.text)),
    ).toEqual([]);
  });
});

describe("aide : questions neuves (tour 175)", () => {
  it.each([
    ["regrouper deux pdf", "modifier-un-pdf"],
    ["la température du camion était trop haute", "controler-une-livraison"],
    ["stock de vin", "faire-un-inventaire"],
    ["noter une table pour ce soir", "noter-une-reservation-par-telephone"],
  ])("« %s » → %s en premier", (q, slug) => expect(searchHelp(q, gerant).guides[0]?.slug).toBe(slug));
  it.each([
    ["je suis en stage est-ce que je suis payé", "309 heures"],
    ["c'est quoi le mot de passe wifi", "demandez-le à votre responsable"],
    ["je suis arrivé en avance", "l'heure exacte"],
    ["mon chef ne me répond pas", "Appelez le restaurant"],
    ["mon chef est injuste", "des faits et des dates"],
    ["je dors mal à cause des horaires", "médecin"],
    ["je veux quitter mon poste", "donnez-lui une lettre"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it.each([
    ["mon responsable m'a oublié sur le planning", "voir-mon-planning"],
    ["j'ai une question sur mes heures", "voir-mes-heures"],
  ])("salarié : « %s » → %s", (q, slug) => expect(salarie(q).guides[0]?.slug).toBe(slug));
  it("un vol n'ouvre pas la déclaration d'accident", () =>
    expect(searchHelp("on m'a piqué la tablette", gerant).guides[0]?.slug).toBe("deconnecter-un-appareil-perdu"));
  it.each([
    "mon chef ne me répond pas",
    "mon chef ne répond pas au téléphone",
    "ma responsable ne répond pas à mes messages",
  ])("« %s » : injoignable, sans consigne de secours", (q) => expect(helpEmergency(q)).toBeNull());
  // CA17-10 : au moindre doute, la consigne de secours reste.
  it.each([
    "mon chef ne répond pas, il est par terre",
    "le chef ne répond pas il est tombé dans l'escalier",
    "mon responsable ne me répond pas il est inconscient",
    "le livreur ne répond pas, il est allongé par terre",
    "le patron ne répond pas quand on le secoue",
    "le chef ne répond pas quand je lui parle il est par terre",
    "mon chef ne me répond pas et il respire mal",
    "mon chef ne répond plus",
    "mon chef est par terre il ne répond pas",
    "le chef ne répond pas",
    "on m'a piqué mon sac et je saigne",
    "on lui a piqué la caisse avec un couteau il saigne",
  ])("« %s » garde les numéros de secours", (q) => expect(helpEmergency(q)?.numbers.length ?? 0).toBeGreaterThan(0));
  it("la pause et le wifi du salarié", () => {
    expect(salarie("ma pause n'est pas comptée").missing ?? "").not.toContain("20 minutes");
    expect(salarie("le wifi ne marche pas").missing ?? "").not.toContain("mot de passe");
    expect(knownRule("coupure à la main")?.titre).not.toBe("Coupures à temps partiel");
  });
});
