import { describe, expect, it } from "vitest";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import type { IntentionId } from "@/lib/ialtair/intentions";
import { heuresDuSmic, smicDuJour, vacancesScolaires } from "@/lib/ialtair/savoir";
import { demandeJoursDeCouverts, simulationDemandee } from "@/lib/ialtair/precision";
import { relireSuite } from "@/lib/ialtair/suites";
import { normaliser } from "@/lib/ialtair/texte";
import { posteRetire, resultatSansPoste } from "@/lib/services/steering/ialtair-postes";
import { QUEL_JOUR_SERA } from "@/lib/services/steering/ialtair-ventes";
import { RENTREES_PREVUES } from "@/lib/services/steering/ialtair-tresorerie";

const apres =
  (sujet: IntentionId, question: string, quand = "novembre", produit: string | null = null) =>
  (q: string) =>
    relireSuite(q, { sujets: [sujet], question, quand, produit });

describe("relireSuite (C15-231)", () => {
  it("un chiffre nommé seul garde la période", () => {
    expect(apres("ca", "ca de novembre")("ticket moyen")).toBe("et ticket moyen");
    // Sans période écrite, rien à garder.
    expect(apres("ca", "ca", "")("ticket moyen")).toBeNull();
    expect(relireSuite("ticket moyen", { sujets: [], question: "", quand: "novembre", produit: null })).toBeNull();
  });
  it("l'autre bout d'un classement", () => {
    expect(apres("ventes_detail", "meilleur jour de novembre")("et le pire")).toBe("pire jour de novembre");
    expect(apres("ventes_detail", "pire jour de novembre")("le meilleur")).toBe("meilleur jour de novembre");
    expect(apres("ca", "ca moyen par jour novembre")("le meilleur")).toBe("meilleur jour de novembre");
    // Un plat n'est pas un jour : les produits qui se vendent le moins.
    expect(apres("meilleures_ventes", "quel plat marche le mieux")("et le pire")).toBe(
      "produits les moins vendus novembre",
    );
  });
  it("les heures et le coût d'un planning", () => {
    const t = apres("equipe_jour", "qui travaille samedi prochain", "samedi prochain");
    expect(t("ca fait combien d heures")).toBe("combien d heures au planning samedi prochain");
    expect(t("ca coute combien")).toBe("combien coute le planning samedi prochain");
    expect(apres("personnel", "heures sup de novembre")("ca coute combien")).toBe(
      "combien coutent mes heures sup novembre",
    );
    expect(apres("absences", "combien d heures au planning novembre")("ca coute combien")).toBeNull();
  });
  it("un produit reste le même", () => {
    const t = apres("ca", "combien de tartes vendues en octobre", "octobre", "tartes");
    expect(t("et par jour")).toBe("ventes de tartes par jour octobre");
    expect(t("ca fait combien d euros")).toBe("combien de tartes vendues en octobre");
    expect(apres("stock", "stock de tomates", "", "tomates")("j en commande combien")).toBe("stock de tomates");
    expect(apres("stock", "stock", "")("j en commande combien")).toBeNull();
  });
  it("« et par jour » après une cible garde la cible", () => {
    const q = "combien il manque pour 220000 euros";
    expect(apres("ca", q)("et par jour")).toBe(q);
  });
  it("la banque : ce qui rentre, ce qui restera", () => {
    const t = apres("tresorerie", "combien d argent sort ce mois ci", "ce mois ci");
    expect(t("et qu est ce qui rentre")).toBe("rentrees d argent prevues ce mois ci");
    expect(t("il me restera combien")).toBe("combien il me restera en banque ce mois ci");
    // Après un objectif, ce qui reste est à vendre.
    expect(apres("objectif", "ou en est mon objectif", "")("il me manque combien")).toBe("ou en est mon objectif");
  });
  it("une baisse en % porte sur le poste dont on parle", () => {
    expect(apres("charges", "mes charges", "")("si je baisse de 10 %")).toBe("si mes charges baissent de 10 %");
    expect(apres("personnel", "masse salariale")("si on baisse de 5 %")).toBe("si le personnel baisse de 5 % novembre");
  });
  it("après une marge, des couverts ou un compte rendu (tour 28)", () => {
    expect(apres("plats", "marge sur le vin", "")("et sur la biere")).toBe("marge sur biere");
    expect(apres("couverts", "combien de couverts hier", "hier")("et de boissons")).toBe("ventes de boissons hier");
    expect(apres("compte_rendu", "resume l annee", "l annee")("les points faibles")).toBe(
      "comment etre plus rentable l annee",
    );
    expect(apres("retards", "qui est le plus souvent en retard", "")("combien de fois")).toBe(
      "qui est le plus souvent en retard",
    );
    expect(apres("ca", "ca de novembre")("et sur la biere")).toBeNull();
  });
  it("après des heures, une moyenne, un seuil ou une simulation (tour 29)", () => {
    const heures = apres("personnel", "qui a fait le plus d heures en novembre", "en novembre");
    expect(heures("et le moins")).toBe("qui a fait le moins d heures en novembre");
    expect(heures("combien d heures")).toBe("qui a fait le plus d heures en novembre");
    expect(apres("absences", "qui est de repos demain", "demain")("et samedi")).toBe("qui est de repos samedi");
    // Le 19 décembre 2026 est un samedi.
    expect(apres("couverts", "combien de clients par jour le 19/12/2026", "le 19/12/2026")("et en moyenne")).toBe(
      "combien de couverts le samedi en moyenne",
    );
    expect(apres("couverts", "couverts de novembre", "novembre")("en moyenne")).toBe(
      "combien de couverts par jour novembre",
    );
    expect(apres("tva", "combien de tva je dois payer")("quand")).toBe("quand payer la tva");
    expect(apres("seuil", "seuil de rentabilite")("si le loyer augmente de 200 euros")).toBe(
      "si mon loyer augmente de 200 euros",
    );
    expect(apres("ca", "si j augmente mes prix de 3 %")("et de 5 %")).toBe("si j augmente mes prix de 5 %");
    // Sans simulation avant, un pourcentage seul ne veut rien dire.
    expect(apres("ca", "ca de novembre")("et de 5 %")).toBeNull();
    expect(apres("compte_rendu", "le mois de novembre est bon", "novembre")("mieux que l an dernier")).toBe(
      "ca novembre par rapport a l an dernier",
    );
    expect(apres("objectif", "ou en est mon objectif")("et par jour")).toBe("ou en est mon objectif");
    expect(apres("haccp", "temperature du frigo 1")("hier soir")).toBe("temperature du frigo 1 hier");
  });
  it("laisse passer ce qui se comprend seul", () => {
    for (const q of ["combien de couverts hier", "et la semaine derniere", "pourquoi", "stock de beurre"])
      expect(apres("ca", "ca de novembre")(q), q).toBeNull();
  });
});

describe("réécritures (tour 27)", () => {
  it.each([
    ["si je reduis mes achats de 10 % je gagne combien", "si mes achats baisse de 10 %"],
    ["si on coupe 10 % des depenses en novembre", "si mes depenses baisse de 10 % en novembre"],
    ["si j augmente", "si j augmente"],
    ["heures prevues samedi", "combien d heures au planning samedi prochain"],
    ["heures prevues samedi dernier", "combien d heures au planning samedi dernier"],
    ["combien de tomates commander", "il me reste combien de tomates"],
  ])("« %s »", (q, attendu) => {
    expect(relireRaccourci(q)).toBe(attendu);
  });
  it("reconnaît le poste mis de côté", () => {
    expect(posteRetire("charges hors loyer")?.dit).toBe("loyer");
    expect(posteRetire("charges sans les salaires")?.dit).toBe("salaires");
    expect(posteRetire("resultat sans les achats")?.dit).toBe("achats de marchandises");
    expect(posteRetire("charges sans la terrasse")).toBeNull();
    expect(resultatSansPoste("mon loyer")).toBe(false);
    expect(resultatSansPoste("resultat sans le loyer")).toBe(true);
  });
  it("les jours à venir et les rentrées d'argent", () => {
    expect(QUEL_JOUR_SERA.test("quel jour sera le plus fort la semaine prochaine")).toBe(true);
    expect(QUEL_JOUR_SERA.test("quel jour ferme la boulangerie")).toBe(false);
    expect(RENTREES_PREVUES.test("rentrees d argent prevues")).toBe(true);
    expect(RENTREES_PREVUES.test("combien d argent sort ce mois ci")).toBe(false);
  });
  it("les vacances d'une saison, seulement si on demande leurs dates", () => {
    const de = (q: string) => vacancesScolaires(q, "2026-12-24")?.texte;
    expect(de("vacances scolaires de fevrier")).toMatch(/^Vacances d'hiver : /);
    expect(de("quand sont les vacances de paques")).toMatch(/^Vacances de printemps : /);
    expect(de("les vacances de noel")).toBeUndefined();
  });
});

describe("suites et écriture au son (tour 33)", () => {
  it("les couverts gardent leur sujet et leur mois", () => {
    const suite = apres("couverts", "mes couverts de novembre");
    expect(suite("par jour")).toBe("couverts moyens par jour novembre");
    expect(suite("et le meilleur jour")).toBe("quel jour j ai eu le plus de couverts en novembre");
    expect(suite("et le pire jour")).toBe("quel jour j ai eu le moins de couverts en novembre");
  });
  it("une baisse des ventes après la trésorerie : combien de temps elle tient", () => {
    expect(apres("tresorerie", "ma tresorerie", "")("et si je perds 10 % de mes ventes")).toBe(
      "si mes ventes baissent de 10 % je tiens combien de temps",
    );
    expect(apres("ca", "ca de novembre")("et si je perds 10 % de mes ventes")).toBeNull();
    expect(relireRaccourci("si je perds 10 % de mes ventes")).toMatch(/^si je vends 10 % de moins/);
  });
  it.each([
    ["conbien de couver hier", "combien de couverts hier"],
    ["mon benefisse de novanbre", "mon benefice de novembre"],
    ["les fraix de samdi", "les frais de samedi"],
    ["pri du beur", "prix du beurre"],
    ["combien jdoi au fournisseur", "combien je dois au fournisseur"],
  ])("« %s »", (ecrit, lu) => {
    expect(normaliser(ecrit)).toBe(lu);
  });
  it.each([
    ["quel jour il y a le plus de monde", true],
    ["record de couverts en novembre", true],
    ["quel jour sera le plus fort en couverts", false],
    ["quel jour j ai le plus de reservations et de clients", false],
    ["meilleur jour en ca", false],
    ["couverts de novembre", false],
  ])("jours comptés en couverts : « %s » %s", (q, oui) => {
    expect(demandeJoursDeCouverts(q)).toBe(oui);
  });
});

describe("réponses signalées par le contre-audit de la v0.2060 (C15-268)", () => {
  it.each([
    ["salaire minimum pour 35 heures", 35],
    ["smic 24h", 24],
    ["smic 39 heures", 39],
    ["smic mensuel", 35],
    ["quel est le smic", null],
    ["combien de salaries au smic", null],
  ])("SMIC : « %s »", (q, heures) => {
    expect(heuresDuSmic(q)).toBe(heures);
  });
  it("le SMIC du mois : l'heure × heures par semaine × 52 ÷ 12", () => {
    const dit = (h: number) => smicDuJour("2026-12-24", h)!.texte.replace(/[\u202f\u00a0]/g, " ");
    // 12,51 × 35 × 52 ÷ 12 = 1 897,35.
    expect(dit(35)).toMatch(/^Environ 1 897,35 € brut par mois pour 35 heures par semaine\./);
    // Au-delà de 35 h, les heures majorées ne sont pas chiffrées : elles sont dites.
    expect(dit(39)).toMatch(/^Environ 1 897,35 € .*plus les heures au-delà de 35, qui sont majorées\./);
    expect(smicDuJour("2026-12-24")!.texte).toMatch(/^12,51 €/);
  });
  it("le coût des heures d'une personne reste dans sa fiche", () => {
    for (const q of ["combien a travaille lou cette semaine", "lou a travaille combien cette semaine", "heures de lou"])
      expect(apres("equipe_jour", q)("ca represente quel cout"), q).toBe("salaire de lou");
    expect(apres("equipe_jour", "qui travaille demain", "demain")("ca represente quel cout")).toBe(
      "combien coute le planning demain",
    );
  });
  it.each(["et si je prends un cuisinier a 2300 euros", "je prends un serveur a 2300 € ca me coute combien"])(
    "« %s »",
    (q) => expect(relireRaccourci(q)).toBe("combien de ventes pour payer un salarie a 2300 euros"),
  );
  it.each([
    [
      "est ce que la chambre froide est restee au froid cette semaine",
      "temperature de la chambre froide cette semaine",
    ],
    ["mes frigos ont bien tenu la temperature hier", "temperatures des frigos hier"],
    ["le congelateur est trop chaud", "temperature du congelateur"],
    ["la chambre froide est en panne", null],
    ["mon frigo a coute combien", null],
  ])("froid : « %s »", (q, attendu) => {
    if (attendu) expect(relireRaccourci(q)).toBe(attendu);
    else expect(relireRaccourci(q)).not.toMatch(/^temperature/);
  });
});

describe("équipe, seuil et comparaison (tour 34)", () => {
  it.each([
    ["qui etait en salle samedi soir", "qui etait en salle samedi dernier au soir"],
    ["est ce que lou peut travailler dimanche", "planning de lou dimanche"],
    ["qu est ce qui m a coute le plus cher en novembre", "plus grosses charges en novembre"],
    ["dates limites dans le frigo", "quels produits periment bientot"],
    ["est ce que je suis trop staffe demain midi", "est ce que j ai trop de monde au planning demain midi"],
    ["combien vendre pour gagner 1000 euros de plus", "combien de ventes pour payer une depense de 1000 euros"],
  ])("« %s »", (q, lu) => expect(relireRaccourci(q)).toBe(lu));
  it("un prêt n'est pas une dépense à couvrir", () => {
    expect(relireRaccourci("combien de temps pour rembourser un pret de 50000 euros")).not.toMatch(
      /^combien de ventes/,
    );
  });
  it("les suites", () => {
    expect(apres("equipe_jour", "qui etait en salle samedi dernier au soir")("et en cuisine")).toBe(
      "qui etait en cuisine samedi dernier au soir",
    );
    expect(apres("seuil", "combien de couverts pour etre rentable")("et avec un ticket a 45 euros")).toBe(
      "combien de couverts pour etre rentable avec un ticket moyen a 45 euros",
    );
    const deux = apres("ca", "compare mes deux restaurants en novembre", "en novembre");
    expect(deux("lequel est le plus rentable")).toBe("quel restaurant est le plus rentable en novembre");
    expect(deux("et sur les salaires")).toBe("masse salariale par restaurant en novembre");
    expect(apres("reservations", "combien de reservations samedi soir", "samedi")("combien de couverts ca fait")).toBe(
      "combien de couverts reserves samedi le soir",
    );
  });
});

describe("simulations (tour 35)", () => {
  it("baisser le ticket moyen n'est pas l'augmenter", () => {
    expect(simulationDemandee("si je baisse le ticket moyen de 2 euros")).toEqual({
      genre: "ticket",
      nombre: "2",
      sens: -1,
    });
    expect(simulationDemandee("si mon ticket moyen baisse de 2 euros")).toMatchObject({ sens: -1 });
    expect(simulationDemandee("si j augmente le ticket moyen de 2 euros")).toMatchObject({ sens: 1 });
  });
  it("« et 30 ? » refait la simulation", () => {
    const suite = apres("couverts", "si je fais 20 couverts de plus par jour");
    expect(suite("et 30")).toBe("si je fais 30 couverts de plus par jour");
    // Deux nombres avant : lequel changer ne se devine pas.
    expect(apres("couverts", "si je fais 20 couverts de plus a 30 euros")("et 40")).toBeNull();
    expect(apres("couverts", "couverts de novembre")("et 30")).toBeNull();
  });
  it.each([
    ["mon loyer c est combien de pour cent du chiffre", "le loyer represente combien"],
    ["de combien ont augmente mes charges depuis un an", "charges le mois dernier par rapport a l an dernier"],
    ["quel mois je vais manquer d argent", "ma tresorerie tient jusqu a quand"],
    ["si l electricite passe a 900 euros par mois", "si l electricite passe a 900 euros"],
    ["quel sera mon solde fin janvier", "combien il me restera en banque fin janvier"],
    ["combien va sortir de mon compte la semaine prochaine", "combien d argent va sortir la semaine prochaine"],
    ["combien d argent je dois encore recevoir", "factures de mes clients"],
    ["a combien j achete le saumon", "prix du saumon"],
    ["quelle est ma note d hygiene", "score hygiene"],
    ["qu est ce qui me coute trop cher", "mes plus grosses charges"],
    ["quand est la prochaine revision de la hotte", "prochain entretien de la hotte"],
    ["c etait comment hier soir niveau monde", "combien de couverts hier soir"],
    ["si je supprime la livraison", "ventes par canal"],
  ])("« %s »", (q, lu) => expect(relireRaccourci(q)).toBe(lu));
});
