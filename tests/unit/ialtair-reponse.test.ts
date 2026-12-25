import { describe, expect, it } from "vitest";
import {
  avertissements,
  certitudeDe,
  chiffre,
  enTexte,
  evolution,
  heures,
  relireReponse,
  sourcesDe,
  valeur,
  type FigureSimple,
  type Reponse,
} from "@/lib/ialtair/reponse";
import { calculer, definir, regleDuTravail } from "@/lib/ialtair/savoir";
import { corriger, normaliser } from "@/lib/ialtair/texte";
import { VOCABULAIRE } from "@/lib/ialtair/intentions";
import { peutDemander } from "@/lib/ialtair/droits";

const f = (value: string | null, x: Partial<FigureSimple> = {}) =>
  chiffre({
    key: "k",
    label: "CA HT",
    value,
    unit: "EUR",
    formula: "somme",
    sources: ["Ventes"],
    period: { from: "2026-12-01", to: "2026-12-22" },
    isDemo: false,
    ...x,
  });
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");

describe("textes d'une réponse", () => {
  it("une donnée absente n'est jamais un zéro", () => {
    expect(valeur(f(null))).toBe("donnée manquante");
    expect(f(null)).toMatchObject({ status: "missing", reliability: "none" });
    expect(plat(valeur(f("0.00")))).toBe("0,00 €");
  });
  it("euros, pourcentages, durées, nombres", () => {
    expect(plat(valeur(f("204814.37")))).toBe("204 814,37 €");
    expect(valeur(f("36.66", { unit: "percent" }))).toBe("36,66 %");
    expect(valeur(f("95", { unit: "minutes" }))).toBe("1 h 35");
    expect(heures(120)).toBe("2 h");
    expect(plat(valeur(f("6066", { unit: "count" })))).toBe("6 066");
  });
  it("évolution en français, rien si une valeur manque", () => {
    expect(plat(evolution(f("110.00"), f("100.00"), "Mois d'avant")!)).toBe("+10,0 % par rapport au mois d'avant");
    expect(plat(evolution(f("90.00"), f("100.00"), "Semaine d'avant")!)).toBe(
      "−10,0 % par rapport à la semaine d'avant",
    );
    expect(plat(evolution(f("90.00"), f("100.00"), "l'an dernier")!)).toBe("−10,0 % par rapport à l'an dernier");
    expect(evolution(f("90.00"), f(null), "l'an dernier")).toBeNull();
    expect(evolution(f("90.00"), undefined, "l'an dernier")).toBeNull();
  });
  it("certitude : absente, partielle, sûre", () => {
    expect(certitudeDe([f(null)])).toBe("absente");
    expect(certitudeDe([f("1.00"), f(null)])).toBe("partielle");
    expect(certitudeDe([f("1.00", { reliability: "low" })])).toBe("partielle");
    expect(certitudeDe([f("1.00")])).toBe("sure");
  });
  it("sources des seuls chiffres connus, avertissements sans doublon", () => {
    expect(sourcesDe([f("1.00"), f(null, { sources: ["Banque"] }), undefined])).toEqual(["Ventes"]);
    expect(avertissements([f("1.00", { warnings: ["a", "b"] }), f("1.00", { warnings: ["a"] })])).toEqual(["a", "b"]);
  });
  it("historique : seule une réponse de la bonne forme est relue", () => {
    const r: Reponse = {
      v: 1,
      suites: [],
      contexte: null,
      blocs: [
        {
          sujet: "ca",
          titre: "Chiffre d'affaires",
          portee: "hier",
          texte: "10 €",
          certitude: "sure",
          chiffres: [{ figure: f("10.00") }],
          points: ["un point"],
          tableau: { colonnes: ["a"], lignes: [["b", "c"]] },
          aSavoir: ["note"],
        },
      ],
    };
    expect(relireReponse([{ name: "ialtair", input: r }])).toEqual(r);
    for (const faux of [null, {}, [], [{ name: "alertes", input: {} }], [{ name: "ialtair", input: { v: 2 } }]])
      expect(relireReponse(faux)).toBeNull();
    expect(plat(enTexte(r))).toBe(
      "Chiffre d'affaires (hier)\n10 €\n- un point\n- CA HT : 10,00 €\n- b · c\nÀ savoir : note",
    );
  });
});

describe("calculs et définitions", () => {
  const calc = (q: string) => {
    const c = calculer(normaliser(q));
    return c ? plat(`${c.texte} ${c.detail.join(" ")}`) : null;
  };
  it("opérations simples, au centime", () => {
    expect(calc("combien font 12,5 fois 48")).toContain("font 600,00");
    expect(calc("100 divisé par 3")).toContain("33,33");
    expect(calc("100 divisé par 0")).toBeNull();
    expect(calc("prix TTC de 120 euros HT à 10 %")).toContain("132,00 €");
  });
  it("sans taux donné, le prix de vente suit le repère, annoncé comme un repère", () => {
    const c = calc("combien je dois vendre une assiette qui me coûte 4,50 euros");
    expect(c).toContain("repère courant de 30 %");
    expect(c).toContain("15,00 € HT");
    expect(calc("quel prix mettre pour un burger à 3 euros de coût")).toContain("10,00 € HT");
    expect(calc("combien me coûte 5 euros")).toBeNull();
  });
  it("TVA et pourcentages exacts", () => {
    expect(calc("combien fait 120 ht en ttc")).toContain("132,00 €");
    expect(calc("350 ttc ça fait combien hors taxe")).toContain("318,18 €");
    expect(calc("15 % de 2400")).toContain("360");
    expect(calc("quel est mon ca")).toBeNull();
  });
  it("une définition n'est donnée que si elle est demandée", () => {
    expect(definir(normaliser("c'est quoi le prime cost"))?.titre).toBe("Prime cost");
    expect(definir(normaliser("mon prime cost de novembre"))).toBeNull();
  });
  it("une règle du travail cite sa source officielle", () => {
    expect(regleDuTravail("repos entre deux services")?.source?.url).toMatch(/^https:\/\//);
    expect(regleDuTravail("ventes par jour", 1)).toBeNull();
  });
});

describe("fautes de frappe", () => {
  const c = (q: string) => corriger(normaliser(q), VOCABULAIRE);
  it("corrige un mot du métier, jamais un prénom ni une autre forme d'un mot connu", () => {
    expect(c("tresorrie")).toBe("tresorerie");
    expect(c("horaires de camille")).toBe("horaires de camille");
    expect(c("la coupe du monde")).toBe("la coupe du monde");
    expect(c("repos dessert viande")).toBe("repos dessert viande");
  });
});

describe("qui peut demander", () => {
  it("un droit de lecture suffit, sinon non", () => {
    expect(peutDemander({ role: "owner" })).toBe(true);
    expect(peutDemander({ role: "staff", permissions: new Set(["dashboard.view"]) })).toBe(false);
  });
});
