import { describe, expect, it } from "vitest";
import { namesParty } from "@/lib/bank/names";
import { D, Money } from "@/lib/finance";
import { amountChange, evolutionText } from "@/lib/finance/compare";
import { dishProfits } from "@/lib/finance/dish-profit";
import { averageHourlyRate } from "@/lib/finance/planning-objectives";
import { purchasesGap } from "@/lib/finance/purchases-check";
import { buildComposition } from "@/lib/haccp/composition";
import { formatLotNumber } from "@/lib/haccp/kitchen-labels";
import { regrouperRappels } from "@/lib/haccp/rappels-bandeau";
import { matchRecall, recalledLotsSince, type RecallProduct } from "@/lib/haccp/recalls";
import { visiteBlanche, type VisiteInput } from "@/lib/haccp/visite-blanche";
import { priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import { dossierItems } from "@/lib/team/dossier";
import { leaveHalfDays } from "@/lib/team/leave-holidays";
import { exitCell } from "@/lib/team/register-csv";
import { searchWorkPermitTypes, WORK_PERMIT_TYPES } from "@/lib/team/work-permits";

/** Visite blanche, rappels, marges et dossiers, à chaque limite. Données fictives, attendus calculés à la main. */
describe("visite blanche", () => {
  const fait = (n: number) => ({ done: n, expected: n, expectedDays: 30, missedDays: 0 });
  const base: VisiteInput = {
    equipment: 4,
    temperatures: fait(240),
    receptionsExpected: null,
    receptionsTotal: 40,
    receptionLastDays: 1,
    cleaningTasks: 10,
    cleaning: fait(300),
    checklistTemplates: 2,
    checklists: fait(60),
    fryers: 1,
    oilLastDays: 2,
    traceLastDays: 0,
    openedExpired: 0,
    coolingLate: 0,
    coolingToEnd: 0,
    productTempsLate: 0,
    correctiveOpen: 0,
    correctiveOldestDays: null,
    pest: {
      contract: true,
      contractExpired: false,
      late: false,
      visited: true,
      scheduled: true,
      lastActivity: "aucune",
    },
    lab: { contract: true, contractExpired: false, late: false, nonConform12m: 0, visits12m: 2, overdueResults: 0 },
    pms: { validated: true, upToDate: true, reviewOverdue: false },
    training: { staff: 5, trained: 1, proven: 1 },
    thermometers: { total: 2, unreliable: 0, due: 0 },
    allergens: { dishes: 12, incomplete: 0 },
    cleaningPeriodic: { total: 2, neverDone: 0, forgotten: [] },
  };
  const ecart = (id: string, x: Partial<VisiteInput>) =>
    visiteBlanche({ ...base, ...x }).gaps.find((g) => g.id === id)?.severity ?? "ok";

  it("étiquettes et réceptions : une semaine en règle, un mois au plus à reprendre", () => {
    expect([7, 8, 30, 31, null].map((n) => ecart("tracabilite-etiquettes", { traceLastDays: n }))).toEqual([
      "ok",
      "mineur",
      "mineur",
      "majeur",
      "majeur",
    ]);
    expect([7, 8, 30, 31, null].map((n) => ecart("reception-controles", { receptionLastDays: n }))).toEqual([
      "ok",
      "mineur",
      "mineur",
      "majeur",
      "majeur",
    ]);
  });

  it("anomalies sans action : important au-delà de deux jours, l'âge est dit", () => {
    const titre = (n: number, vieux: number) =>
      visiteBlanche({ ...base, correctiveOpen: n, correctiveOldestDays: vieux }).gaps.map((g) => [g.severity, g.title]);
    expect(titre(1, 2)).toEqual([["mineur", "1 anomalie sans action corrective notée"]]);
    expect(titre(2, 3)).toEqual([
      ["majeur", "2 anomalies sans action corrective notée, la plus ancienne depuis 3 jours"],
    ]);
  });

  it("un seul appareil s'écrit au singulier", () => {
    const textes = (equipment: number) => JSON.stringify(visiteBlanche({ ...base, equipment }).ok);
    expect(textes(1)).toMatch(/1 équipement(?!s)/);
    expect(textes(2)).toContain("2 équipements");
  });
});

describe("rappels de produits", () => {
  const fiche = { gtins: [], lots: [], brand: "Exemplia", label: "Jambon blanc fumé tranché", references: null };
  const etiquette = (id: string, name: string, x: Partial<RecallProduct> = {}): RecallProduct => ({
    kind: "etiquette",
    id,
    name,
    brand: "Exemplia",
    ...x,
  });
  it("même marque et trois mots communs au plus, dans l'ordre de la fiche", () => {
    const r = matchRecall(fiche as never, [etiquette("1", "Tranché fumé blanc jambon")])!;
    expect(r.strength).toBe("a_verifier");
    expect(r.reasons).toEqual(["Tranché fumé blanc jambon : même marque et « jambon, blanc, fume » dans le nom"]);
    expect(matchRecall(fiche as never, [etiquette("1", "Jambon", { brand: "Autre" })])).toBeNull();
    const beaucoup = Array.from({ length: 21 }, (_, i) => etiquette(String(i), `Jambon ${i}`));
    const m = matchRecall(fiche as never, beaucoup)!;
    expect([m.reasons.length, m.products.length]).toEqual([8, 20]);
  });

  it("lot livré après la clôture, pas au même instant", () => {
    const clos = new Date("2026-12-10T12:00:00Z");
    const p = (id: string, at: string | null) =>
      etiquette(id, "Jambon", { lot: "AB123", at: at === null ? null : new Date(at) });
    const vus = recalledLotsSince(
      { lots: ["AB123"] } as never,
      [p("egal", "2026-12-10T12:00:00Z"), p("apres", "2026-12-10T12:00:01Z"), p("sans", null)],
      clos,
    );
    expect(vus.map((x) => x.id)).toEqual(["apres"]);
  });

  it("bandeau : un produit par ligne, au degré le plus grave et à la date la plus récente", () => {
    const a = (label: string, strength: string, jour: string) => ({
      label,
      strength,
      publishedAt: new Date(`2026-12-${jour}T00:00:00Z`),
    });
    const l = regrouperRappels([
      a("Pâté", "a_verifier", "09"),
      a("Jambon", "probable", "01"),
      a("jambon", "certain", "03"),
      a("Jambon", "a_verifier", "02"),
      a("Brie", "certain", "05"),
    ]);
    expect(l.map((x) => [x.label, x.strength, x.publishedAt.toISOString().slice(8, 10), x.rappels])).toEqual([
      ["Brie", "certain", "05", 1],
      ["jambon", "certain", "03", 3],
      ["Pâté", "a_verifier", "09", 1],
    ]);
  });
});

describe("étiquettes maison", () => {
  it("numéro de lot", () => {
    expect([formatLotNumber("2026-12-05", 7), formatLotNumber("2026-12-05", 100)]).toEqual([
      "L261205-07",
      "L261205-100",
    ]);
    for (const [jour, n] of [
      ["2026-12-5", 1],
      ["2026-12-05", 0],
      ["2026-12-05", 1.5],
    ] as const)
      expect(() => formatLotNumber(jour, n)).toThrow("Lot : jour ou séquence invalide");
  });

  it("composition du plus lourd au plus léger, le non pesable à la fin dans l'ordre de la fiche", () => {
    const l = (itemId: string, quantity: string, unit: string) => ({ itemId, subRecipeId: null, quantity, unit });
    const lignes = [
      l("oeuf", "2", "pièce"),
      l("sel", "50", "g"),
      l("lait", "1", "L"),
      l("farine", "1", "kg"),
      l("citron", "1", "pièce"),
    ];
    const recettes = new Map([
      ["r", { id: "r", name: "Pâte", allergens: [], lines: lignes }],
      [
        "g",
        {
          id: "g",
          name: "Gâteau",
          allergens: [],
          lines: [
            { itemId: null, subRecipeId: "r", quantity: "1", unit: "kg" },
            { itemId: null, subRecipeId: "x", quantity: "2", unit: "kg" },
          ],
        },
      ],
    ]);
    const produits = new Map(
      lignes.map((x) => [x.itemId, { name: x.itemId, allergens: [], verified: x.itemId !== "sel" }]),
    );
    const pate = buildComposition("r", recettes, produits);
    expect(pate.map((x) => x.name)).toEqual(["lait", "farine", "sel", "oeuf", "citron"]);
    expect(pate.filter((x) => x.toCheck).map((x) => x.name)).toEqual(["sel"]);
    const gateau = buildComposition("g", recettes, produits);
    expect(gateau.map((x) => [x.name, x.toCheck ?? false, x.parts?.length ?? 0])).toEqual([
      ["Préparation", true, 0],
      ["Pâte", false, 5],
    ]);
    expect(buildComposition("r", recettes, produits, 5)).toHaveLength(5);
    expect(buildComposition("r", recettes, produits, 6)).toEqual([]);
  });
});

describe("marges, achats et banque", () => {
  const f = (value: string | null) => ({ value });
  const periode = (x: object = {}) =>
    ({
      revenueHt: f("1000"),
      payroll: f("300"),
      otherCharges: f("200"),
      profitBeforeTax: f("200"),
      tax: f("50"),
      costOfGoods: f("300"),
      ...x,
    }) as never;
  const plat = {
    key: "p",
    label: "Plat",
    group: null,
    quantity: new D(10),
    revenueHt: Money.of("100"),
    unitCost: Money.of("3"),
  };
  it("bénéfice d'un plat : charges au prorata du CA, impôt au taux de la période", () => {
    const [r] = dishProfits([plat as never], periode()).rows;
    // Matière 30, marge 70 ; charges 500 ÷ 1 000 × 100 = 50 ; reste 20, impôt 25 % = 5.
    expect([r!.margin, r!.overhead, r!.profitBeforeTax, r!.tax, r!.profitAfterTax, r!.unitProfitAfterTax]).toEqual([
      "70.00",
      "50.00",
      "20.00",
      "5.00",
      "15.00",
      "1.50",
    ]);
    for (const x of [{ payroll: f(null) }, { otherCharges: f(null) }, { revenueHt: f("0") }, { revenueHt: f(null) }]) {
      const [s] = dishProfits([plat as never], periode(x)).rows;
      expect([s!.margin, s!.overhead, s!.profitAfterTax]).toEqual(["70.00", null, null]);
    }
  });

  it("achats anormalement bas : moins de la moitié de l'habitude", () => {
    const g = (a: string | null, ca: string | null, b: string | null, cb: string | null) =>
      purchasesGap({ purchasesHt: a, revenueHt: ca }, { purchasesHt: b, revenueHt: cb });
    // 10 % contre 30 % : il manque 20 % de 1 000 €.
    expect(g("100", "1000", "300", "1000")).toEqual({ currentPct: "10.0", usualPct: "30.0", missingHt: "200.00" });
    expect(g("149.99", "1000", "300", "1000")).not.toBeNull();
    expect(g("49.99", "1000", "100", "1000")).not.toBeNull();
    for (const x of [
      g("150", "1000", "300", "1000"),
      g("10", "1000", "99", "1000"),
      g(null, "1000", "300", "1000"),
      g("100", null, "300", "1000"),
      g("100", "1000", null, "1000"),
      g("100", "1000", "300", null),
      g("100", "0", "300", "1000"),
      g("100", "1000", "300", "0"),
    ])
      expect(x).toBeNull();
  });

  it("prix à l'unité de stock", () => {
    const kg = { unit: "kg", packSize: null };
    const p = (x: object) =>
      priceInStockUnit(
        { label: "Riz", reference: null, quantity: null, unit: "kg", unitPriceHt: null, lineHt: null, ...x } as never,
        kg,
      );
    expect(p({ quantity: "2", lineHt: "5" })).toEqual({ quantity: "2", unitPriceHt: "2.5" });
    expect(p({ quantity: "2", unitPriceHt: "3" })).toEqual({ quantity: "2", unitPriceHt: "3" });
    expect(p({ quantity: "0", unitPriceHt: "3" })).toEqual({ quantity: "1", unitPriceHt: "3" });
    expect(p({ quantity: " ", unitPriceHt: "0" })).toEqual({ quantity: "1", unitPriceHt: "0" });
    expect(p({ quantity: "2", lineHt: "0" })).toEqual({ quantity: "2", unitPriceHt: "0" });
    expect(p({ quantity: "2", lineHt: "-1" })).toMatchObject({ quantity: null, why: "montant illisible" });
    expect(p({ quantity: "2" })).toMatchObject({ quantity: null, why: "montant illisible" });
    expect(p({ unitPriceHt: "-1" })).toMatchObject({ quantity: null, why: "quantité et prix illisibles" });
    expect(p({ quantity: "1e15", lineHt: "1" })).toMatchObject({ quantity: null });
  });

  it("un seul mot propre suffit à nommer un fournisseur, tous les mots courants sinon", () => {
    expect(namesParty("PRLV SEPA DURANCEL", "Durancel Marée")).toBe(true);
    expect(namesParty("VIR PARIS DISTRIBUTION", "Paris Distribution")).toBe(true);
    expect(namesParty("VIR PARIS", "Paris Distribution")).toBe(false);
    expect(namesParty("PRLVDURANCEL", "Durancel")).toBe(true);
    expect(namesParty("CB BIOCOOP", "Bio")).toBe(false);
    expect(namesParty("CB CHALLES", "Lhalles")).toBe(false);
    expect(namesParty("SALAIRE DURANCEL", "Durancel")).toBe(false);
    expect(namesParty("VIR PARIS", "Paris")).toBe(false);
  });

  it("évolutions et taux horaire moyen", () => {
    expect([amountChange("110", "100"), amountChange("100", "0"), amountChange("100.06", "100")]).toEqual([
      "+10,0 %",
      null,
      "+0,1 %",
    ]);
    expect([evolutionText("200"), evolutionText("200.1"), evolutionText("900")]).toEqual(["+200,0 %", "× 3,0", "× 10"]);
    // (13 × 35 + 16 × 17,5) ÷ 52,5 = 14 ; chargé à 42,5 % : 19,95.
    const c = [
      { rate: "13", weeklyHours: "35" },
      { rate: "16", weeklyHours: "17.5" },
      { rate: "99", weeklyHours: null },
    ];
    expect(averageHourlyRate(c, "42.5")).toEqual({ gross: "14.00", loaded: "19.95", contracts: 2 });
    expect(averageHourlyRate([c[2]!, { rate: "1", weeklyHours: "0" }], null)).toEqual({
      gross: "50.00",
      loaded: null,
      contracts: 2,
    });
    expect(averageHourlyRate([], "42")).toBeNull();
  });
});

describe("dossiers et congés", () => {
  it("titre de travail : prévenu soixante jours avant", () => {
    const etat = (workPermitExpiry: string | null) =>
      dossierItems({
        today: "2026-12-01",
        hasEmail: true,
        hasNir: true,
        hasIban: true,
        hasEmergency: true,
        nationality: "X",
        workPermitType: "Carte",
        workPermitExpiry,
        medicalVisitDate: null,
        fileCategories: [],
        signedKinds: [],
        pendingKinds: [],
        hasContract: true,
        contractEnd: null,
      }).find((x) => x.label === "Titre de travail")!;
    expect(etat(null).status).toBe("manquant");
    expect(etat("2026-11-30")).toMatchObject({ status: "alerte", detail: "Expiré le 30/11/2026" });
    expect(etat("2026-12-01").detail).toContain("Expire le 01/12/2026");
    expect(etat("2027-01-30").status).toBe("alerte");
    expect(etat("2027-01-31").status).toBe("ok");
  });

  it("sortie au registre, recherche d'un titre et longs congés", () => {
    const s = (lastEndDate: string | null, transfer: string | null = null) =>
      exitCell({ lastEndDate, transfer } as never, "2026-12-10");
    expect([s(null), s("2026-12-09"), s("2026-12-10"), s("2026-12-11", "depart"), s("2026-12-01", "depart")]).toEqual([
      "",
      "09/12/2026",
      "10/12/2026 (prévue)",
      "11/12/2026 (mutation prévue)",
      "01/12/2026 (mutation)",
    ]);
    const vide = searchWorkPermitTypes("  ");
    expect(vide).toEqual(WORK_PERMIT_TYPES);
    expect(vide).not.toBe(WORK_PERMIT_TYPES);
    expect(searchWorkPermitTypes("temporaire CDD").length).toBeGreaterThan(0);
    expect(searchWorkPermitTypes("zzz")).toEqual([]);
    // 366 jours lus au plus : du 1er janvier 2026 au 1er janvier 2027, moins 52 dimanches, soit 314 jours.
    const long = { part: "journee", startDate: "2026-01-01", endDate: "2028-12-31" };
    expect(leaveHalfDays(long, "ouvrables")).toBe(628);
    expect(leaveHalfDays({ ...long, part: "matin", endDate: "2026-01-04" }, "ouvres")).toBe(2);
  });
});
