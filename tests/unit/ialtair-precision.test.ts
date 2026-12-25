import { describe, expect, it } from "vitest";
import {
  correspond,
  documentDemande,
  lieuDemande,
  moisAClasser,
  priseDemandee,
  produitsQuiBougentDans,
  momentDemande,
  nonPrisEnCompte,
  produitsVendus,
  salaireDUnePersonne,
  serviceDemande,
} from "@/lib/ialtair/precision";
import { periodeImpossible } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";

const TODAY = "2026-12-23";
const n = normaliser;

describe("ce que la question précise", () => {
  it("produits nommés, jamais une période ou un mot du métier", () => {
    for (const [q, attendu] of [
      ["Combien de vin ai-je vendu hier", ["vin"]],
      ["CA des desserts en novembre", ["desserts"]],
      ["combien de côtes de bœuf vendues samedi", ["cotes de boeuf"]],
      ["on vend plus de vin ou de bière", ["vin", "biere"]],
      ["le dessert le plus vendu", ["dessert"]],
      ["CA de novembre", []],
      ["ventes de la semaine dernière", []],
      ["chiffre d'affaires du restaurant", []],
      ["les plats les plus vendus", []],
      ["combien de clients hier", []],
      ["recettes du week-end", []],
    ] as const)
      expect(produitsVendus(n(q)), q).toEqual(attendu);
  });
  it("service et lieu ; midi et soir ensemble demandent une comparaison", () => {
    expect(serviceDemande(n("on a fait combien hier soir"))).toBe("soir");
    expect(serviceDemande(n("ventes midi et soir"))).toBeNull();
    expect(serviceDemande(n("CA de cet après-midi"))).toBeNull();
    expect(nonPrisEnCompte(n("CA de cet après-midi"), "ca")).toEqual(["après-midi"]);
    expect(momentDemande(n("qui travaille demain matin"))).toBe("matin");
    expect(lieuDemande(n("couverts en terrasse"))).toBe("terrasse");
    expect(nonPrisEnCompte(n("marge du midi"), "marge")).toEqual(["midi"]);
    expect(nonPrisEnCompte(n("marge de novembre"), "marge")).toEqual([]);
    expect(nonPrisEnCompte(n("qui travaille ce soir"), "equipe_jour")).toEqual([]);
  });
  it("« vins » trouve « Vin rouge », pas « Vinaigrette »", () => {
    expect(correspond("Vin rouge", "vins")).toBe(true);
    expect(correspond("Vinaigrette", "vin")).toBe(false);
    expect(correspond("Côte de bœuf 1 kg", "cotes de boeuf")).toBe(true);
    expect(correspond(null, "vin")).toBe(false);
  });
  it("salaire d'une personne, mais pas la masse salariale", () => {
    for (const q of [
      "combien gagne mon serveur",
      "Alex gagne combien",
      "le salaire de Camille",
      "combien coûte Maël",
      "mon chef est payé combien",
    ])
      expect(salaireDUnePersonne(n(q)), q).toBe(true);
    for (const q of [
      "salaires de décembre",
      "combien gagne le restaurant",
      "combien coûte le beurre",
      "combien coûte internet",
      "masse salariale du mois",
      "on gagne combien",
    ])
      expect(salaireDUnePersonne(n(q)), q).toBe(false);
  });
});

describe("périodes impossibles", () => {
  it("signale une date qui n'existe pas ou une fin avant le début", () => {
    for (const q of [
      "CA du 31 février",
      "CA du 31/04/2026",
      "CA du 29 février",
      "du 10 au 5 décembre",
      "du 10 décembre au 5 décembre",
      "du 31 au 30 novembre",
      "du 01/12/2026 au 01/11/2026",
    ])
      expect(periodeImpossible(n(q), TODAY), q).not.toBeNull();
    expect(periodeImpossible(n("du 10 au 5 décembre"), TODAY)).toContain("du 05/12/2026 au 10/12/2026");
  });
  it("laisse passer les périodes justes, même à cheval sur deux années", () => {
    for (const q of [
      "CA du 28 février",
      "CA du 29/02/2024",
      "du 1er au 15 novembre",
      "du 20 décembre au 5 janvier",
      "moitié 50/50",
      "hier",
    ])
      expect(periodeImpossible(n(q), TODAY), q).toBeNull();
  });
});

describe("IA.LTAIR : mots cherchés dans les documents", () => {
  it.each([
    ["quel document parle de ramonage", ["ramonage"]],
    ["quels contrats mentionnent la chambre froide", ["chambre", "froide"]],
    ["cherche préavis dans mes contrats", ["preavis"]],
    ["dans quel contrat parle-t-on de la franchise", ["franchise"]],
    ["où est écrit le numéro de police", ["numero", "police"]],
    ["quels documents sont à renouveler", null],
    ["quel contrat expire bientôt", null],
  ])("%s", (q, mots) => {
    expect(documentDemande(normaliser(q))).toEqual(mots);
  });
});

describe("moisAClasser", () => {
  it("retrouve le poste et le sens", () => {
    expect(moisAClasser("quel mois j ai eu le plus de charges")).toEqual({
      poste: "charges",
      sujet: "charges",
      sens: "haut",
    });
    expect(moisAClasser("quel mois a ete le pire pour la masse salariale")).toMatchObject({
      poste: "personnel",
      sens: "haut",
    });
    expect(moisAClasser("quel mois a eu la pire marge")).toMatchObject({ poste: "marge", sens: "bas" });
    expect(moisAClasser("quel mois a eu le meilleur food cost")).toMatchObject({ poste: "matiere", sens: "bas" });
    expect(moisAClasser("mon plus mauvais mois en couverts")).toMatchObject({ poste: "couverts", sens: "bas" });
    expect(moisAClasser("mes charges par mois")).toMatchObject({ poste: "charges" });
  });
  it("laisse les autres questions", () => {
    for (const q of [
      "quel mois j ai vendu le plus",
      "mes charges fixes par mois",
      "charges de ce mois",
      "quel mois de charges",
    ])
      expect(moisAClasser(q), q).toBeNull();
  });
});

describe("produitsQuiBougentDans", () => {
  it("retrouve l'évolution demandée", () => {
    for (const [q, sens] of [
      ["quel plat a progresse", "hausse"],
      ["quel plat est en baisse", "baisse"],
      ["quels produits se vendent moins qu avant", "baisse"],
      ["produits qui ne se vendent plus", "arretes"],
      ["nouveaux produits vendus ce mois ci", "nouveaux"],
    ])
      expect(produitsQuiBougentDans(q!), q).toBe(sens);
  });
  it("laisse les prix d'achat et les classements", () => {
    for (const q of [
      "quels produits ont augmente",
      "quel produit a augmente de prix",
      "les plats les plus vendus",
      "plats les moins rentables",
      "mes ventes ont baisse",
    ])
      expect(produitsQuiBougentDans(q), q).toBeNull();
  });
});

describe("priseDemandee", () => {
  it("lit la famille rapportée aux clients", () => {
    for (const [q, f] of [
      ["combien de desserts pour 100 clients", "desserts"],
      ["quelle part des clients prend un dessert", "dessert"],
      ["taux de prise des vins", "vins"],
      ["combien de clients prennent un cafe", "cafe"],
    ])
      expect(priseDemandee(q!), q).toBe(f);
    for (const q of ["combien de serveurs pour 100 couverts", "combien de desserts vendus", "combien de clients hier"])
      expect(priseDemandee(q), q).toBeNull();
  });
});
