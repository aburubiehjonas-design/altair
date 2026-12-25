/** IA.LTAIR : une question redite autrement, et les mots de la question que la réponse n'utilise pas (CA15-35 à CA15-41). */
import { describe, expect, it } from "vitest";
import { relireRaccourci } from "@/lib/ialtair/calculs";
import { motsOublies, signalerOublis } from "@/lib/ialtair/mots-oublies";
import type { Bloc } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { normaliser } from "@/lib/ialtair/texte";

const relu = (q: string) => relireRaccourci(normaliser(q));
const dit = (sujet: Bloc["sujet"], titre: string, texte: string, plus: Partial<Bloc> = {}): Bloc => ({
  sujet,
  titre,
  portee: null,
  texte,
  certitude: "sure",
  ...plus,
});

describe("mots de la question absents de la réponse", () => {
  const ventes = dit("ca", "Chiffre d'affaires", "1 000 € HT.", {
    points: ["Couverts +4 % par rapport au mois d'avant."],
  });

  it("le dit en tête et ne se présente plus comme sûre", () => {
    const [b] = signalerOublis("combien pese le vin", [ventes]);
    expect(b!.texte).toBe("Je n'ai pas su tenir compte de « vin » : voici ce que j'ai de plus proche. 1 000 € HT.");
    expect(b!.certitude).toBe("partielle");
  });
  it("un point sur l'écart des couverts ne donne pas leur nombre", () => {
    expect(motsOublies("couverts de novembre", [ventes])).toEqual(["couverts"]);
    expect(motsOublies("couverts de novembre", [dit("couverts", "Couverts et ticket moyen", "410 couverts.")])).toEqual(
      [],
    );
  });
  it("une liste de contrôles qui cite les frigos ne donne pas leurs degrés", () => {
    const controles = dit("haccp", "HACCP aujourd'hui", "3 contrôles à faire.", {
      tableau: { colonnes: ["Contrôle"], lignes: [["Frigos (intérieur)"]] },
    });
    expect(motsOublies("un frigo est monte trop haut", [controles])).toEqual(["frigo"]);
    expect(motsOublies("les releves des frigos sont faits", [controles])).toEqual([]);
  });
  it("laisse une réponse qui reprend le mot, un refus, ou ce que la personne écarte", () => {
    const vin = dit("ca", "Ventes : vin", "20 vendus.");
    expect(signalerOublis("ventes de vin", [vin])).toEqual([vin]);
    expect(motsOublies("ventes hors cafe", [ventes])).toEqual([]);
    expect(motsOublies("ventes de vin", [dit("refus", "Ventes", "Pas d'accès.")])).toEqual([]);
  });
  it("retrouve le nom d'une personne", () => {
    expect(motsOublies("heures de alex", [dit("absences", "Heures", "120 h en tout.")], ["Alex"])).toEqual(["Alex"]);
    expect(motsOublies("heures de alex", [dit("absences", "Heures", "Alex Fictif : 12 h.")], ["Alex"])).toEqual([]);
  });
});

describe("une même demande, plusieurs façons de la dire", () => {
  it.each([
    ["Est-ce qu'un frigo a dépassé la limite ?", "temperatures relevees"],
    ["Des soucis de froid ces derniers jours ?", "temperatures relevees des 7 derniers jours"],
    ["Mon congélateur va bien ?", "temperature du congelateur"],
    ["Le vin se vend mieux quel jour", "quel jour on vend le plus de vin"],
    ["Quel jour les desserts se vendent le moins en novembre", "quel jour on vend le moins de desserts en novembre"],
    ["Combien pèse le vin dans mes ventes de novembre", "part de vin dans le ca en novembre"],
    ["Compare les formules de novembre et d'octobre", "difference ventes de formules entre novembre et octobre"],
    ["Si je sers 8 formules midi de plus par jour", "si je vends 8 formules midi de plus par jour"],
    ["Si j'ajoute 5 cocktails par soir", "si je vends 5 cocktails de plus par jour"],
    ["20 cafés en plus par jour ça me ferait combien", "si je vends 20 cafes en plus par jour"],
    ["Mes achats alimentaires de novembre", "combien j ai depense en nourriture en novembre"],
    ["Couverts de novembre 2025", "combien de couverts en novembre 2025"],
    ["Quelle charge a le plus baissé", "quelles charges ont baisse"],
    ["Quelle dépense a explosé ce mois-ci", "quelles charges ont augmente ce mois ci"],
    ["Quelles pannes sont ouvertes", "materiel en panne"],
    ["On est fermés quand", "prevision fermeture des 30 prochains jours"],
    ["Quels jours on ferme en janvier", "prevision fermeture en janvier"],
  ])("%s", (question, attendu) => {
    expect(relu(question)).toBe(attendu);
  });
  it("garde une question de frigo qui parle d'autre chose", () => {
    for (const q of ["le frigo est en panne", "quand nettoyer le frigo", "prix d un frigo"])
      expect(relu(q)).not.toMatch(/^temperature/);
  });
});

describe("suites", () => {
  const avant = {
    sujets: ["absences"] as const,
    question: "heures de lou en decembre",
    quand: "decembre",
    produit: null,
  };
  it("« et en tout ? » après une personne : toute l'équipe", () => {
    expect(relireSuite("et en tout", avant)).toBe("combien d heures travaillees decembre");
  });
  it("« par ticket moyen » après les établissements : chacun encore", () => {
    expect(
      relireSuite("par ticket moyen", {
        ...avant,
        sujets: ["ca"],
        question: "classe les etablissements par chiffre",
        quand: "",
      }),
    ).toBe("ticket moyen par restaurant");
  });
});
