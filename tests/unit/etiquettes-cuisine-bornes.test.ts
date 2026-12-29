import { describe, expect, it } from "vitest";
import {
  allergenLine,
  allergensToCheck,
  avisConservationLongue,
  compositionSegments,
  compositionText,
  formatLotNumber,
  isLabelFormat,
  LABEL_FORMATS,
  joursSaisis,
  kitchenLabelKindLabel,
  labelDateShort,
  labelDateTitle,
  labelDlc,
  labelFormat,
  labelStartTitle,
  lotPrefix,
  nomLibrePossible,
  shelfText,
} from "@/lib/haccp/kitchen-labels";
import { buildComposition, gramsOf, type CompositionItem, type CompositionRecipe } from "@/lib/haccp/composition";

/** Étiquettes de cuisine aux dates limites : attendus écrits à la main (audit 360°, chantier 12, tour 160). */
const day = "2026-12-30";

describe("date limite imprimée", () => {
  const dlc = (o: Partial<Parameters<typeof labelDlc>[0]>) => labelDlc({ kind: "production", day, days: 3, ...o });
  it("durée de 0 à 90 jours, jamais inventée", () => {
    expect(dlc({})).toEqual({ dlc: "2027-01-02", days: 3, capped: false });
    expect([dlc({ days: 0 })?.dlc, dlc({ days: 90 })?.dlc]).toEqual([day, "2027-03-30"]);
    expect([dlc({ days: -1 }), dlc({ days: 91 }), dlc({ days: 1.5 }), dlc({ days: null })]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(dlc({ kind: "temoin", days: null })).toEqual({ dlc: "2027-01-04", days: 5, capped: false });
  });
  it.each([
    ["ouverture", "2027-01-01", "dlc", "2027-01-01", true],
    ["decongelation", "2027-01-01", "dlc", "2027-01-01", true],
    ["ouverture", "2027-01-02", "dlc", "2027-01-02", false],
    ["ouverture", "2026-12-30", "ddm", "2026-12-30", true],
    ["ouverture", "2026-12-29", "ddm", "2027-01-02", false],
    ["production", "2027-01-01", "dlc", "2027-01-02", false],
  ] as const)("%s, date d'origine %s (%s) : %s", (kind, originalDlc, originalDateKind, expected, capped) => {
    expect(dlc({ kind, originalDlc, originalDateKind })).toEqual({ dlc: expected, days: 3, capped });
  });
  it("« J+3 », ou « date d'origine » quand elle l'a emporté", () => {
    // 23 h 30 UTC le 29 : déjà le 30 à Paris.
    const text = (dlcIso: string, originalDlc: string | null) =>
      shelfText({ dlc: dlcIso, originalDlc, producedAt: new Date("2026-12-29T23:30:00Z"), shelfLifeDays: 3 });
    expect([text("2027-01-01", "2027-01-01"), text("2027-01-02", "2027-01-02"), text("2027-01-01", null)]).toEqual([
      "date d'origine",
      "J+3",
      "J+3",
    ]);
  });
  it("avis au-delà de 3 jours, sauf durée déjà décidée", () => {
    expect([3, 4, 90, 91, 4.5, null].map((j) => !!avisConservationLongue(j, null))).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect([avisConservationLongue(7, 7), !!avisConservationLongue(7, 5)]).toEqual([null, true]);
    expect(["3,5", "12 j", "123456", "a1"].map(joursSaisis)).toEqual(["3,5", "12", "1234", "1"]);
  });
});

it("textes de chaque sorte d'étiquette", () => {
  const kinds = ["production", "ouverture", "temoin", "decongelation"];
  expect(kinds.map((k) => labelDateTitle(k))).toEqual([
    "À consommer jusqu'au",
    "DLC secondaire · à consommer jusqu'au",
    "À garder jusqu'au",
    "Décongelé · à consommer jusqu'au",
  ]);
  expect(labelDateTitle("ouverture", "ddm")).toContain("de préférence avant");
  expect(kinds.map((k) => labelDateShort(k))).toEqual(["DLC", "DLC sec.", "Garder", "DLC"]);
  expect(labelDateShort("ouverture", "ddm")).toBe("DDM sec.");
  expect(kinds.map(labelStartTitle)).toEqual(["Fabriqué le", "Ouvert le", "Service du", "Mis à décongeler le"]);
  expect([kitchenLabelKindLabel("temoin"), kitchenLabelKindLabel("autre")]).toEqual(["Plat témoin", "autre"]);
  expect([labelFormat("62x29").code, labelFormat("inconnu").code]).toEqual(["62x29", "62x100"]);
  expect([isLabelFormat("102x152"), isLabelFormat("inconnu")]).toEqual([true, false]);
});

it("numéro de lot : jour et rang du jour", () => {
  expect([formatLotNumber(day, 1), formatLotNumber(day, 100), lotPrefix(day)]).toEqual([
    "L261230-01",
    "L261230-100",
    "L261230-",
  ]);
  for (const [d, n] of [
    [day, 0],
    [day, 1.5],
    ["30/12/2026", 1],
  ] as const)
    expect(() => formatLotNumber(d, n)).toThrow("Lot");
});

describe("composition", () => {
  const item = (name: string, allergens: string[] = [], verified = true): CompositionItem => ({
    name,
    allergens,
    verified,
  });
  const items = new Map([
    ["creme", item("Crème fraîche", ["lait"])],
    ["farine", item("Farine de blé", ["gluten"])],
    ["sel", item("Sel")],
    ["oeuf", item("Œufs frais", ["oeufs"], false)],
  ]);
  const use = (itemId: string | null, quantity: string, unit: string, subRecipeId: string | null = null) => ({
    itemId,
    subRecipeId,
    quantity,
    unit,
  });
  const recipe = (id: string, lines: ReturnType<typeof use>[], allergens: string[] = []): CompositionRecipe => ({
    id,
    name: `Fiche ${id}`,
    allergens,
    lines,
  });
  const build = (...recipes: CompositionRecipe[]) =>
    buildComposition(recipes[0]!.id, new Map(recipes.map((r) => [r.id, r])), items);

  it("du plus lourd au plus léger, les pièces ensuite dans l'ordre de la fiche", () => {
    const list = build(
      recipe("a", [
        use("oeuf", "3", "pièce"),
        use("sel", "5", "g"),
        use("absent", "1", "pièce"),
        use("farine", "0.5", "kg"),
        use("creme", "50", "cl"),
      ]),
    );
    expect(list.map((x) => x.name)).toEqual(["Farine de blé", "Crème fraîche", "Sel", "Œufs frais", "Ingrédient"]);
    expect(list.map((x) => !!x.toCheck)).toEqual([false, false, false, true, true]);
    expect([gramsOf("1.5", "L"), gramsOf("2", "ml"), gramsOf("1", "pièce")].map((x) => x && Number(x))).toEqual([
      1500,
      2,
      null,
    ]);
  });
  it("sous-fiche détaillée ; vide ou absente, elle est à vérifier", () => {
    const list = build(
      recipe("a", [use(null, "1", "kg", "b"), use(null, "2", "kg", "c"), use(null, "3", "kg", "d")]),
      recipe("b", [use("creme", "1", "L")], ["sesame"]),
      recipe("c", []),
    );
    expect(list.map((x) => [x.name, !!x.toCheck])).toEqual([
      ["Préparation", true],
      ["Fiche c", true],
      ["Fiche b", false],
    ]);
    expect(compositionText([list[2]!])).toBe("Fiche b (sésame) [Crème fraîche (lait)]");
    expect(allergensToCheck([list[2]!])).toBe(false);
    expect(allergensToCheck(list)).toBe(true);
    expect(allergensToCheck([])).toBe(true);
    expect(allergensToCheck([{ ...list[2]!, parts: [list[1]!] }])).toBe(true);
  });
  it("une fiche qui s'utilise elle-même s'arrête à six niveaux", () => {
    let depth = 0;
    for (let x = build(recipe("a", [use(null, "1", "kg", "a")]))[0]; x; x = x.parts?.[0]) depth++;
    expect(depth).toBe(6);
  });
  it.each([
    ["Lait entier", "lait", false],
    ["Lait de vache", "lait", false],
    ["Lait de coco", "lait", true],
    ["Lait végétal", "lait", true],
    ["Sauce laitue", "lait", true],
    ["Pain sans gluten", "gluten", true],
    ["Mélange sans blé ni gluten", "gluten", true],
    ["Fruits à coque", "fruits_coque", false],
    ["Salade de fruits", "fruits_coque", true],
    ["Œufs durs", "oeufs", false],
  ])("« %s » : l'allergène %s est ajouté : %s", (name, allergen, added) => {
    expect(compositionText([{ name, allergens: [allergen] }]).includes("(")).toBe(added);
  });
  it("ligne des allergènes et nom libre", () => {
    expect(allergenLine(["lait", "gluten", "lait", "inconnu"])).toBe("GLUTEN, LAIT");
    expect([nomLibrePossible(["Sauce tomate"], "Sauce"), nomLibrePossible(["Crème brûlée "], " creme brulee")]).toEqual(
      [true, false],
    );
  });
});

describe("composition imprimée", () => {
  const produit = (name: string): CompositionItem => ({ name, allergens: [], verified: true });
  it("sans poids connu, les ingrédients gardent l'ordre de la fiche, après ceux qui ont un poids", () => {
    const items = new Map(["sel", "poivre", "farine", "eau", "ail"].map((n) => [n, produit(n)]));
    const ligne = (itemId: string, quantity: string, unit: string) => ({ itemId, subRecipeId: null, quantity, unit });
    const recipes = new Map<string, CompositionRecipe>([
      [
        "r",
        {
          id: "r",
          name: "Pâte",
          allergens: [],
          lines: [
            ligne("sel", "1", "piece"),
            ligne("farine", "200", "g"),
            ligne("poivre", "1", "piece"),
            ligne("eau", "500", "g"),
            ligne("ail", "200", "g"),
          ],
        },
      ],
    ]);
    expect(buildComposition("r", recipes, items).map((x) => x.name)).toEqual(["eau", "farine", "ail", "sel", "poivre"]);
  });

  it("seul l'allergène est en gras, et la virgule ne l'est jamais", () => {
    expect(
      compositionSegments([
        { name: "Sel", allergens: [] },
        { name: "Crème fraîche", allergens: ["lait"] },
        { name: "Lait entier", allergens: ["lait"] },
      ]),
    ).toEqual([
      { text: "Sel, ", bold: false },
      { text: "Crème fraîche", bold: true },
      { text: " (", bold: false },
      { text: "lait", bold: true },
      { text: "), ", bold: false },
      { text: "Lait entier", bold: true },
    ]);
  });

  it("un nom déjà pris parmi plusieurs n'est pas proposé une seconde fois", () => {
    expect(nomLibrePossible(["Sauce tomate", "Sauce", "Riz"], "sauce")).toBe(false);
  });

  it("dimensions des étiquettes : celles écrites sur les rouleaux", () => {
    for (const f of LABEL_FORMATS) expect(`${f.widthMm}x${f.heightMm}`).toBe(f.code);
  });
});
