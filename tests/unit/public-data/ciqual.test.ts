import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  buildCiqualIndex,
  computeNutrition,
  matchCiqual,
  nameTokens,
  parseCiqualValue,
  parseCiqualXlsx,
} from "@/lib/public-data/ciqual";

/** Noms réels de la table Ciqual 2025 (relevés le 21/12/2026 sur le fichier officiel). */
const FOODS = [
  [16400, "Beurre à 80% MG minimum, doux"],
  [16402, "Beurre à 80% MG, demi-sel"],
  [16415, "Beurre à 39-41% MG, léger, doux"],
  [15202, "Beurre de cacahuète ou pâte d'arachide"],
  [20009, "Carotte, crue"],
  [20010, "Carotte, cuite"],
  [19417, "Crème 30% MG, fluide, UHT"],
  [19410, "Crème 30% MG, épaisse, rayon frais"],
  [19411, "Crème d'Isigny, >= 35% MG"],
  [18000, "Crème de cassis"],
  [9436, "Farine de blé tendre ou froment T55 (pour pains)"],
  [9435, "Farine de blé tendre ou froment T65"],
  [9520, "Farine de riz"],
  [22000, "Oeuf cru"],
  [22001, "Oeuf, blanc (blanc d'oeuf), cru"],
  [22010, "Oeuf dur"],
  [31016, "Sucre blanc"],
  [31017, "Sucre roux"],
  [9100, "Riz blanc, cru"],
  [9125, "Riz basmati, cuit, sans sel ajouté"],
  [9810, "Pâtes sèches, standard, crues"],
  [9811, "Pâtes sèches, standard, cuites, sans sel ajouté"],
  [9815, "Pâtes fraîches, aux oeufs, crues"],
  [6254, "Boeuf, steak haché 15% MG cru"],
  [6250, "Boeuf, steak haché 5% MG cru"],
  [6255, "Boeuf, steak haché 15% MG cuit"],
  [13009, "Citron, chair sans peau, sans pépins, cru"],
  [13125, "Citron, zeste, cru"],
  [28803, "Jambon cuit, fumé"],
  [28900, "Jambon cuit, supérieur"],
  [27001, "Ciboulette, fraîche"],
  [27002, "Ciboulette, séchée"],
  [36003, "Mayonnaise (70% MG min.), préemballée"],
  [25085, "Pâtes à la bolognaise (spaghetti, tagliatelles…), préemballées"],
] as const;
const index = buildCiqualIndex(FOODS.map(([code, name]) => ({ code, name })));
const m = (n: string) => matchCiqual(n, index)?.name ?? null;

describe("Ciqual : rapprochement automatique d'un produit", () => {
  it("retrouve l'ingrédient cru et non transformé courant", () => {
    expect(m("Beurre doux 250g")).toBe("Beurre à 80% MG minimum, doux");
    expect(m("Beurre demi-sel")).toBe("Beurre à 80% MG, demi-sel");
    expect(m("Carottes")).toBe("Carotte, crue");
    expect(m("Crème liquide 35% 1L")).toBe("Crème 30% MG, fluide, UHT");
    expect(m("Crème fraîche épaisse")).toBe("Crème 30% MG, épaisse, rayon frais");
    expect(m("Farine T55 25 kg")).toBe("Farine de blé tendre ou froment T55 (pour pains)");
    expect(m("Farine de riz")).toBe("Farine de riz");
    expect(m("Oeufs frais x30")).toBe("Oeuf cru");
    expect(m("Œufs frais (démo)")).toBe("Oeuf cru");
    expect(m("Crème entière 35 % (démo)")).toBe("Crème 30% MG, fluide, UHT");
    expect(m("Beurre doux (plaquette 250 g)")).toBe(m("Beurre doux"));
    expect(m("Sucre en poudre 1kg")).toBe("Sucre blanc");
    expect(m("Riz basmati")).toBe("Riz blanc, cru");
    expect(m("Spaghetti n°5 Barilla 5kg")).toBe("Pâtes sèches, standard, crues");
    expect(m("Tagliatelles fraîches")).toBe("Pâtes fraîches, aux oeufs, crues");
    expect(m("Steak haché 15%")).toBe("Boeuf, steak haché 15% MG cru");
    expect(m("Citron jaune")).toBe("Citron, chair sans peau, sans pépins, cru");
    expect(m("Jambon blanc")).toBe("Jambon cuit, supérieur");
    expect(m("Ciboulette")).toBe("Ciboulette, fraîche");
    expect(m("Mayonnaise")).toBe("Mayonnaise (70% MG min.), préemballée");
  });

  it("ne propose rien plutôt qu'un aliment faux", () => {
    expect(m("Glaçons")).toBeNull();
    expect(m("Bière blonde")).toBeNull();
    expect(m("Emballage carton 30x40")).toBeNull();
    expect(m("")).toBeNull();
  });

  it("normalise les noms (accents, quantités, pourcentages)", () => {
    expect(nameTokens("Crème fraîche 30 % 1L")).toEqual(["creme", "pc30"]);
    expect(nameTokens("Oignons jaunes 10 kg")).toEqual(["oignon", "jaune"]);
  });
});

describe("Ciqual : lecture du fichier officiel", () => {
  it("lit les valeurs, « < x » et « traces » comptés 0 et signalés, « - » absent", () => {
    expect(parseCiqualValue("1,7")).toEqual({ value: "1.7", below: false });
    expect(parseCiqualValue("< 0,3")).toEqual({ value: "0", below: true });
    expect(parseCiqualValue("traces")).toEqual({ value: "0", below: true });
    expect(parseCiqualValue("-")).toEqual({ value: null, below: false });
    expect(parseCiqualValue(undefined)).toEqual({ value: null, below: false });
  });

  it("lit un classeur .xlsx au format de la table 2025 (en-têtes reconnus par leur texte)", () => {
    const heads = [
      "alim_code",
      "alim_nom_fr",
      "alim_ssgrp_nom_fr",
      "Energie,\nRèglement\nUE N°\n1169\n2011 (kcal\n100 g)",
      "Protéines,\nN x\nfacteur de\nJones (g\n100 g)",
      "Glucides\n(g\n100 g)",
      "Sucres\n(g\n100 g)",
      "Lipides\n(g\n100 g)",
      "AG\nsaturés\n(g\n100 g)",
      "Fibres\nalimentaires\n(g\n100 g)",
      "Sel\nchlorure\nde\nsodium\n(g\n100 g)",
    ];
    const row1 = [
      "16400",
      "Beurre à 80% MG minimum, doux",
      "beurres",
      "745",
      "0,7",
      "0,8",
      "0,8",
      "82,2",
      "53,9",
      "-",
      "< 0,05",
    ];
    const strings = [...heads, ...row1];
    const L = "ABCDEFGHIJK";
    const cell = (c: number, r: number, i: number) => `<c r="${L[c]}${r}" t="s"><v>${i}</v></c>`;
    const sheet = `<worksheet><sheetData><row r="1">${heads.map((_, c) => cell(c, 1, c)).join("")}</row><row r="2">${row1
      .map((_, c) => cell(c, 2, heads.length + c))
      .join("")}</row></sheetData></worksheet>`;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const shared = `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`;
    const xlsx = zipSync({ "xl/worksheets/sheet1.xml": strToU8(sheet), "xl/sharedStrings.xml": strToU8(shared) });
    const foods = parseCiqualXlsx(xlsx);
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({
      code: 16400,
      name: "Beurre à 80% MG minimum, doux",
      subgroup: "beurres",
      values: { kcal: "745", protein: "0.7", fat: "82.2", saturatedFat: "53.9", fibre: null, salt: "0" },
      belowThreshold: ["salt"],
    });
  });

  it("refuse un fichier dont les colonnes ont changé", () => {
    const xlsx = zipSync({
      "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"></row></sheetData></worksheet>'),
    });
    expect(() => parseCiqualXlsx(xlsx)).toThrow(/colonnes introuvables/);
  });
});

describe("Ciqual : valeurs nutritionnelles d'une fiche", () => {
  const beurre = {
    kcal: "745",
    protein: "0.7",
    carbs: "0.8",
    sugars: "0.8",
    fat: "82.2",
    saturatedFat: "53.9",
    fibre: null,
    salt: "0",
  };
  const farine = {
    kcal: "344",
    protein: "10",
    carbs: "71.8",
    sugars: "1.5",
    fat: "1.2",
    saturatedFat: "0.2",
    fibre: "4.2",
    salt: "0.01",
  };

  it("somme exacte, par portion et pour 100 g, couverture et nutriment absent", () => {
    const n = computeNutrition(
      [
        { grams: "100", per100g: beurre, belowThreshold: ["salt"] },
        { grams: "400", per100g: farine },
        { grams: "500", per100g: null },
        { grams: null, per100g: farine },
      ],
      "4",
    );
    // kcal : 745 + 4 × 344 = 2121 → 530,25 par portion → 530.
    expect(n.perPortion?.kcal).toBe("530");
    expect(n.perPortion?.protein).toBe("10.2");
    expect(n.perPortion?.fibre).toBeNull();
    expect(n.missingNutrients).toEqual(["fibre"]);
    expect(n.per100g?.kcal).toBe("424");
    expect(n.coveragePct).toBe(50);
    expect(n).toMatchObject({
      linesTotal: 4,
      linesCovered: 2,
      linesNoFood: 1,
      linesUnknownWeight: 1,
      belowThreshold: true,
    });
  });

  it("rien de couvert : valeurs inconnues, jamais 0", () => {
    const n = computeNutrition([{ grams: null, per100g: null }], "2");
    expect(n.perPortion).toBeNull();
    expect(n.coveragePct).toBeNull();
  });
});

import { gramsOf, recipeNutrition } from "@/lib/recipes/nutrition";

describe("fiche technique : grammes et sous-recettes", () => {
  it("ramène chaque unité en grammes, ou rien", () => {
    expect(gramsOf("0.25", "kg", { unit: "kg" })?.grams.toString()).toBe("250");
    expect(gramsOf("4", "cl", { unit: "L" })).toMatchObject({ fromVolume: true });
    expect(gramsOf("4", "cl", { unit: "L" })?.grams.toString()).toBe("40");
    expect(gramsOf("2", "pièce", { unit: "pièce", content: { quantity: "125", unit: "g" } })?.grams.toString()).toBe(
      "250",
    );
    expect(gramsOf("2", "pièce", { unit: "pièce" })).toBeNull();
  });

  it("déplie une sous-recette à la part utilisée", () => {
    const sucre = {
      kcal: "400",
      protein: "0",
      carbs: "100",
      sugars: "100",
      fat: "0",
      saturatedFat: "0",
      fibre: "0",
      salt: "0",
    };
    const recipes = new Map([
      [
        "sirop",
        {
          id: "sirop",
          portions: "1",
          yieldQuantity: "1",
          yieldUnit: "L",
          sellingPriceTtc: null,
          vatRate: "0.10",
          lines: [{ itemId: "sucre", subRecipeId: null, quantity: "500", unit: "g" }],
        },
      ],
      [
        "cocktail",
        {
          id: "cocktail",
          portions: "10",
          yieldQuantity: null,
          yieldUnit: null,
          sellingPriceTtc: null,
          vatRate: "0.10",
          lines: [{ itemId: null, subRecipeId: "sirop", quantity: "20", unit: "cl" }],
        },
      ],
      [
        "boucle",
        {
          id: "boucle",
          portions: "1",
          yieldQuantity: null,
          yieldUnit: null,
          sellingPriceTtc: null,
          vatRate: "0.10",
          lines: [{ itemId: null, subRecipeId: "boucle", quantity: "1", unit: "portion" }],
        },
      ],
    ]);
    const items = new Map([["sucre", { unit: "kg", per100g: sucre }]]);
    // 20 cl de sirop = 1/5 de 500 g de sucre = 100 g → 400 kcal pour 10 portions = 40 kcal.
    expect(recipeNutrition("cocktail", recipes, items)?.perPortion?.kcal).toBe("40");
    expect(recipeNutrition("boucle", recipes, items)).toBeNull();
    expect(recipeNutrition("absente", recipes, items)).toBeNull();
  });
});
