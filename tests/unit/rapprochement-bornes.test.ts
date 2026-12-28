import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance/decimal";
import {
  claimablePriceGap,
  compareLine,
  gapsLeftByInvoice,
  knownUnit,
  labelIndex,
  labelMatcher,
  labelSimilarity,
  lineMatcher,
  matchDocument,
  overchargedHt,
  priceGapWithinTolerance,
  toStock,
  unitPriceGap,
  type DocumentLine,
  type ExpectedLine,
} from "@/lib/finance/document-match";

/** Contrôle des bons et factures aux seuils : attendus calculés à la main (audit 360°, chantier 12, tour 160). */
const d = (v: string) => new D(v);
const line = (o: Partial<ExpectedLine> = {}): ExpectedLine => ({
  lineId: "l1",
  itemId: "i1",
  name: "Beurre doux",
  unit: "kg",
  quantity: "10",
  unitPriceHt: "2.50",
  ...o,
});
const doc = (o: Partial<DocumentLine> = {}): DocumentLine => ({
  label: "Beurre doux",
  quantity: "10",
  unit: "kg",
  ...o,
});

describe("écart de prix", () => {
  it.each([
    ["0.05", "0.5", true],
    ["-0.05", "0.5", true],
    ["0.051", "0.5", false],
    ["0.05", "0", false],
    ["0.05", null, false],
    ["0", null, true],
  ])("écart de %s € sur 10 €, tolérance %s %% : %s", (gap, pct, within) => {
    expect(priceGapWithinTolerance(d(gap), d("10"), pct)).toBe(within);
  });
  it.each([
    ["montant de ligne exact au centime : aucun écart", "1.3333", "1.335", "3", "4.00", "0"],
    ["un centime de moins sur la ligne : écart gardé", "1.33", "1.335", "3", "3.99", "-0.01"],
    ["gobelets : 0,3 centime compte", "0.024", "0.021", "5000", null, "0.003"],
    ["pile 1 % et pile 10 centimes", "0.101", "0.1", "100", null, "0.001"],
    ["9,9 centimes sur la ligne", "0.101", "0.1", "99", null, "0"],
    ["0,9 % d'écart", "0.1009", "0.1", "1000", null, "0"],
    ["quantité inconnue", "0.101", "0.1", null, null, "0"],
    ["prix convenu nul", "0.004", "0", "100", null, "0"],
  ])("%s", (_, price, expected, quantity, lineHt, gap) => {
    expect(
      unitPriceGap(d(price), d(expected), quantity ? d(quantity) : null, lineHt ? d(lineHt) : null).toFixed(),
    ).toBe(gap);
  });
  it("à réclamer : l'écart réel dès que l'arrondi dépasse un centime sur la ligne", () => {
    const claim = (quantity: string) => claimablePriceGap(d("1.40"), d("1.335"), d("0.06"), d(quantity)).toFixed();
    expect([claim("2"), claim("3")]).toEqual(["0.06", "0.065"]);
  });
});

describe("ressemblance des libellés", () => {
  it("part des mots communs, pluriels et mots courts", () => {
    // 2 mots sur 2 retrouvés, parmi 4 : racine quatrième de 1/2.
    expect(labelSimilarity("Beurre doux", "BEURRE DOUX AOP 82% 1KG")).toBeCloseTo(0.8409, 4);
    expect(labelSimilarity("BEURRE DOUX AOP 82% 1KG", "Beurre doux")).toBeCloseTo(0.8409, 4);
    expect(labelSimilarity("Tomates rondes", "tomate ronde")).toBe(1);
    expect(labelSimilarity("Bus", "Bu")).toBe(0);
    expect(labelSimilarity("Vin b", "vin")).toBe(1);
    expect(labelSimilarity("", "")).toBe(0);
    expect(labelSimilarity("12", "12")).toBe(1);
    expect(labelSimilarity("12", "Beurre")).toBe(0);
  });
  it("deux libellés qui se contredisent : note divisée par deux, dans la liste comme deux à deux", () => {
    // 1 mot sur 2 retrouvé, parmi 3 : 0,5 × (1/3)^0,25 = 0,38 ; doux et demi-sel : 0,19.
    const note = (0.5 * (1 / 3) ** 0.25) / 2;
    expect(labelSimilarity("Beurre demi sel", "beurre doux")).toBeCloseTo(note, 10);
    const near = labelIndex(["Beurre demi sel"]);
    expect(near("beurre doux", 0.3)).toEqual([]);
    expect(near("beurre doux", 0.1)[0]!.score).toBeCloseTo(note, 10);
  });
  it("grande liste : mêmes notes, dans l'ordre, à chaque recherche", () => {
    const near = labelIndex(["Beurre fermier cru", "Crème", "Beurre doux", "12", "12"]);
    for (let i = 0; i < 2; i++) {
      const found = near("beurre doux", 0.3);
      expect(found.map((f) => f.i)).toEqual([0, 2]);
      expect(found[0]!.score).toBeCloseTo(0.5 * (1 / 3) ** 0.25, 10);
      expect(near("beurre doux", 1)).toEqual([{ i: 2, score: 1 }]);
      expect(near("12", 0.5)).toEqual([
        { i: 3, score: 1 },
        { i: 4, score: 1 },
      ]);
    }
  });
  it("meilleur de la liste : à note égale, le premier", () => {
    const best = labelMatcher([
      { name: "Sel fin" },
      { name: "Sel gros" },
      { name: "Sel gros gris" },
      { name: "Sel gros" },
    ]);
    expect(best("sel")!.item.name).toBe("Sel fin");
    expect(best("gros fin")!.item.name).toBe("Sel fin");
    expect(best("SEL GROS")).toEqual({ item: { name: "Sel gros" }, score: 1 });
    expect(best("gros sel gris")!.item.name).toBe("Sel gros gris");
    expect(best("poivre")).toBeNull();
  });
});

describe("quantité du bon en unité de stock", () => {
  const to = (e: Parameters<typeof toStock>[0], q: string, unit: string | null, label = "") => {
    const r = toStock(e, d(q), unit, label);
    return r.q?.toFixed() ?? r.why;
  };
  const kg = { unit: "kg" },
    L = { unit: "L" },
    piece = { unit: "pièce" };
  it("mesures d'une même famille", () => {
    expect(to(kg, "500", "g")).toBe("0.5");
    expect(to(kg, "2", "tonnes")).toBe("2000");
    expect(to(kg, "2000000", "mg")).toBe("2");
    expect(to(L, "5", "dl")).toBe("0.5");
    expect(to(L, "2", "hl")).toBe("200");
    expect(to(piece, "2", "dz")).toBe("24");
    expect(to(kg, "2", "L")).toBe("unité « L » non convertible en kg (poids ↔ volume)");
    expect(to(kg, "2", "dz")).toBe("unité « dz » non convertible en kg");
  });
  it("colis : le conditionnement de la commande, sinon la contenance du libellé", () => {
    expect(to({ ...L, packSize: "30" }, "3", "fûts")).toBe("90");
    expect(to(L, "3", "fûts", "BIERE FUT 30L")).toBe("90");
    expect(to(kg, "2", "sac", "FARINE SAC 25KG")).toBe("50");
    expect(to({ ...piece, packSize: "0" }, "3", "colis")).toBe("unité « colis » non convertible en pièce");
  });
  it("comptage : bouteille et pièce se valent, avec ou sans conditionnement", () => {
    expect(to(piece, "4", "bouteilles")).toBe("4");
    expect(to({ ...piece, packSize: "6" }, "4", "bouteilles")).toBe("4");
  });
  it("mot inconnu : un colis seulement si la commande tombe juste", () => {
    expect(to({ ...piece, packSize: "6", quantity: "12" }, "2", "zorg")).toBe("12");
    expect(to({ ...piece, packSize: "6", quantity: "10" }, "2", "zorg")).toContain("« zorg » non convertible");
    expect(to({ ...piece, packSize: "6" }, "2", "zorg")).toContain("« zorg » non convertible");
  });
  it("sans unité : la quantité telle quelle, sauf si seule la conversion donne la commande", () => {
    expect(to({ ...L, packSize: "30", quantity: "90" }, "3", null)).toBe("90");
    expect(to({ ...L, packSize: "30", quantity: "80" }, "3", null)).toBe("3");
    expect(to({ ...L, packSize: "30", quantity: "3" }, "3", null)).toBe("3");
    expect(to({ ...L, quantity: "90" }, "3", null, "BIERE FUT 30L")).toBe("90");
    expect(to({ ...L, quantity: "80" }, "3", null, "BIERE FUT 30L")).toBe("3");
  });
  it("litres d'un produit compté à la pièce : divisés par sa contenance", () => {
    const keg = { ...piece, content: { quantity: "30", unit: "L" } } as Parameters<typeof toStock>[0];
    expect(to(keg, "90", "L")).toBe("3");
    expect(to(keg, "90", "kg")).toContain("indiquez la contenance (pièce)");
    expect(to(piece, "90", "L")).toContain("indiquez la contenance (pièce)");
  });
  it("écritures d'une unité", () => {
    expect(["le kg", "par pièce", "1 kg", "kg net", "l", "Btl.", "net", "", null].map(knownUnit)).toEqual([
      "kg",
      "pièce",
      "kg",
      "kg",
      "L",
      "bouteille",
      null,
      null,
      null,
    ]);
  });
});

describe("ligne attendue et ligne du document", () => {
  const cmp = (e: ExpectedLine | null, l: DocumentLine | null, pct?: string) => {
    const r = compareLine(e, l, 0, { priceTolerancePct: pct });
    return [
      r.gaps.join("+"),
      r.quantityGap?.toFixed() ?? null,
      r.priceGap?.toFixed() ?? null,
      r.impactHt?.toFixed() ?? null,
      r.note,
    ];
  };
  it.each<[string, ExpectedLine | null, DocumentLine | null, (string | null)[]]>([
    ["absente du document", line(), null, ["manquant", "-10", null, "-25.00", null]],
    ["commandée à zéro et absente", line({ quantity: "0" }), null, ["", "0", null, "0.00", null]],
    ["non commandée", null, doc({ lineHt: "12,345" }), ["en_plus", null, null, "12.35", null]],
    ["non commandée, sans montant", null, doc(), ["en_plus", null, null, null, null]],
    ["identique", line(), doc({ lineHt: "25" }), ["", "0", "0", "0.00", null]],
    ["prix plus haut", line(), doc({ lineHt: "26" }), ["prix", "0", "0.1", "1.00", null]],
    ["2 kg de plus", line(), doc({ quantity: "12", lineHt: "30" }), ["quantite", "2", "0", "5.00", null]],
    [
      "prix au gramme",
      line(),
      doc({ quantity: "10000", unit: "g", unitPriceHt: "0.0026" }),
      ["prix", "0", "0.1", "1.00", null],
    ],
    [
      "quantité illisible, prix sans unité",
      line(),
      doc({ quantity: null, unit: null, unitPriceHt: "2,50" }),
      ["a_verifier", null, "0", null, "quantité illisible"],
    ],
    [
      "quantité illisible, prix au kilo",
      line(),
      doc({ quantity: "?", unitPriceHt: "2.50" }),
      ["a_verifier", null, null, null, "quantité illisible ; prix non comparable"],
    ],
    ["rupture écrite 0", line(), doc({ quantity: "0" }), ["manquant", "-10", null, "-25.00", null]],
    [
      "rupture écrite 0, frais de 3 €",
      line(),
      doc({ quantity: "0", lineHt: "3" }),
      ["manquant", "-10", null, "-22.00", null],
    ],
    [
      "commandée sans prix",
      line({ unitPriceHt: "0" }),
      doc({ lineHt: "25" }),
      ["a_verifier", "0", null, null, "commandé sans prix"],
    ],
    [
      "retour en quantité négative",
      line(),
      doc({ quantity: "-1", lineHt: "-2.50" }),
      ["quantite+a_verifier", "-11", null, null, "prix non comparable"],
    ],
    ["rien des deux côtés", null, null, ["", null, null, null, null]],
  ])("%s", (_, e, l, expected) => {
    expect(cmp(e, l)).toEqual(expected);
  });
  it("tolérance de 4 % : 10 centimes sur 2,50 € sont affichés sans être signalés", () => {
    expect(compareLine(line(), doc({ lineHt: "26" }), 0, { priceTolerancePct: "4" })).toMatchObject({
      gaps: [],
      priceWithinTolerance: true,
    });
    expect(cmp(line(), doc({ lineHt: "26" }), "3.9")[0]).toBe("prix");
  });
});

describe("document entier", () => {
  const cream = line({ lineId: "l2", itemId: "i2", name: "Crème liquide", unit: "L", quantity: "4", unitPriceHt: "3" });
  const creamDoc = doc({ label: "Crème liquide", quantity: "4", unit: "L", lineHt: "12" });
  const keys = (m: ReturnType<typeof matchDocument>) => m.lines.map((l) => l.gaps.join("+"));

  it("un produit livré en deux lignes est réuni", () => {
    const m = matchDocument(
      [line(), cream],
      [doc({ quantity: "4", lineHt: "10" }), creamDoc, doc({ quantity: "6", lineHt: "15" })],
    );
    expect(m).toMatchObject({ status: "ok", gapCount: 0 });
    expect(m.lines).toHaveLength(2);
  });
  it("deux prix différents, ou deux lignes de commande possibles : rien n'est réuni", () => {
    const parts = [doc({ quantity: "4", unitPriceHt: "2.50" }), doc({ quantity: "6", unitPriceHt: "2.60" })];
    expect(keys(matchDocument([line()], parts))).toEqual(["quantite", "en_plus"]);
    const same = [doc({ quantity: "4", lineHt: "10" }), doc({ quantity: "6", lineHt: "15" })];
    const twice = [line({ quantity: "4" }), line({ lineId: "l9", quantity: "6" })];
    expect(matchDocument(twice, same).status).toBe("ok");
    expect(keys(matchDocument([line()], [doc({ quantity: "4" }), doc({ quantity: null })]))).toEqual([
      "quantite",
      "en_plus",
    ]);
  });
  it("la référence l'emporte sur le libellé", () => {
    const m = matchDocument(
      [line({ references: ["REF-12"] }), line({ lineId: "l3", name: "Beurre salé" })],
      [doc({ label: "Beurre salé", reference: "ref 12", lineHt: "25" })],
    );
    expect(m.lines.map((l) => l.score)).toEqual([1.01, 0]);
    expect(keys(m)).toEqual(["", "manquant"]);
  });
  it("un autre nom connu du produit suffit, et un libellé lointain non", () => {
    const e = line({ aliases: ["Plaquette laitière"] });
    expect(matchDocument([e], [doc({ label: "plaquette laitiere", lineHt: "25" })]).status).toBe("ok");
    expect(keys(matchDocument([line()], [doc({ label: "Beurre salé demi" })]))).toEqual(["manquant", "en_plus"]);
  });
  it("lignes communes et lignes en trop", () => {
    const count = lineMatcher([line(), cream]);
    expect(count([doc(), doc({ label: "Poivre" }), doc({ label: "Sel" })])).toEqual({ matched: 1, extra: 2 });
    expect(count([])).toEqual({ matched: 0, extra: 0 });
  });
  it("surfacturation : seulement ce qui est facturé en plus et signalé", () => {
    const read = [doc({ lineHt: "26" }), { ...creamDoc, lineHt: "11" }];
    const m = matchDocument([line(), cream], read);
    expect(m).toMatchObject({ status: "ecart", gapCount: 2 });
    expect([m.impactHt.toFixed(), overchargedHt(m).toFixed()]).toEqual(["0.00", "1.00"]);
    const tolerated = matchDocument([line(), cream], read, { priceTolerancePct: "10" });
    expect(tolerated.status).toBe("ok");
    expect(overchargedHt(tolerated).toFixed()).toBe("0.00");
  });
  it("facture à vérifier : seuls les écarts du bon encore incertains restent", () => {
    const note = matchDocument(
      [line(), cream],
      [doc({ quantity: "8", lineHt: "20" }), { ...creamDoc, quantity: "3", lineHt: "9" }],
    );
    const invoice = matchDocument([line(), cream], [doc({ lineHt: "25" }), { ...creamDoc, quantity: null }]);
    expect(invoice.status).toBe("a_verifier");
    const left = gapsLeftByInvoice(note, invoice);
    expect(left.lines.map((l) => l.expected!.lineId)).toEqual(["l2"]);
    expect(left).toMatchObject({ status: "ecart", gapCount: 1 });
    expect(gapsLeftByInvoice(note, note)).toBe(note);
    expect(gapsLeftByInvoice(note, null)).toBe(note);
  });
});
