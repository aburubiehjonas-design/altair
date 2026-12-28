import { describe, expect, it } from "vitest";
import {
  classifyTransaction,
  matchTransaction,
  netVat,
  vatPeriods,
  type InvoiceCandidate,
} from "@/lib/bank/cash-rules";
import { type Figure } from "@/lib/finance";
import { ExactSum } from "@/lib/finance/exact-sum";
import {
  exitUnitCost,
  isValuationMethod,
  valuationLabel,
  valueStock,
  type ValuationInput,
  type ValuationMethod,
} from "@/lib/finance/valuation";
import {
  comparisonFlags,
  figureText,
  rankEstablishments,
  shareOfRevenue,
  weekChange,
  weeklyDigestText,
  type ComparisonRow,
  type DigestInput,
} from "@/lib/purchasing/establishment-ranking";
import { resolveFamily, similarFamily } from "@/lib/purchasing/families";
import { inventoryExport } from "@/lib/purchasing/inventory-export";
import { expandUpcE, gs1CheckDigit, normalizeBarcode } from "@/lib/stock/barcode";
import { returnVisitDue } from "@/lib/team/return-visit";
import { addDays } from "@/lib/team/planning";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";

/** Petits modules peu tenus jusqu'ici, à chaque limite. Données fictives, attendus calculés à la main. */
describe("codes-barres", () => {
  it("clé vérifiée, une seule forme par produit", () => {
    expect([gs1CheckDigit("400638133393"), gs1CheckDigit("1"), gs1CheckDigit("")]).toEqual([1, 7, 0]);
    expect(normalizeBarcode(" 4006381-333931 ")).toBe("4006381333931");
    expect(normalizeBarcode("012345000065")).toBe("0012345000065");
    expect(normalizeBarcode("04006381333931")).toBe("4006381333931");
    // 1 devant, donc une clé différente : 14 chiffres gardés.
    expect(normalizeBarcode("14006381333938")).toBe("14006381333938");
    expect([normalizeBarcode(null), normalizeBarcode(" - ")]).toEqual([null, null]);
    expect(() => normalizeBarcode("4006381333932")).toThrow("clé de contrôle");
    expect(() => normalizeBarcode("123456789")).toThrow("8, 12, 13 ou 14");
    expect(() => normalizeBarcode("12a45678")).toThrow("chiffres uniquement");
  });
  it.each([
    ["01234505", "012000003455"],
    ["01234523", "012200003453"],
    ["01234531", "012300000451"],
    ["01234543", "012340000053"],
    ["01234565", "012345000065"],
    ["04252614", "042100005264"],
    ["01234564", null],
    ["21234565", null],
    ["0123456", null],
  ])("code court %s : %s", (court, long) => {
    expect(expandUpcE(court)).toBe(long);
  });
});

describe("valeur du stock", () => {
  const input: ValuationInput = {
    baseline: { quantity: "10", unitCost: "2" },
    lots: [
      { date: "2026-01-02", quantity: "5", unitPrice: "3" },
      { date: "2026-01-09", quantity: "5", unitPrice: "4" },
      { date: "2026-01-10", quantity: "0", unitPrice: "99" },
    ],
    lastPrice: "5",
  };
  const v = (m: ValuationMethod, q: string, i: ValuationInput = input) => {
    const r = valueStock(m, q, i);
    return [r.unitCost?.toString() ?? null, r.value?.toFixed() ?? null];
  };
  it("dernier prix, moyenne pondérée, premier entré premier sorti", () => {
    expect(v("dernier_prix", "12")).toEqual(["5", "60.00"]);
    // (10 × 2 + 5 × 3 + 5 × 4) ÷ 20 = 2,75.
    expect(v("cump", "12")).toEqual(["2.75", "33.00"]);
    // Il reste les entrées récentes : 5 × 4 + 5 × 3 + 2 × 2 = 39.
    expect(v("fifo", "12")).toEqual(["3.25", "39.00"]);
    expect([v("fifo", "5")[1], v("fifo", "20")[1], v("fifo", "25")[1]]).toEqual(["20.00", "55.00", "80.00"]);
    expect([v("fifo", "0"), v("cump", "-1")]).toEqual([
      ["5", "0.00"],
      ["5", "0.00"],
    ]);
  });
  it("prix inconnu : jamais zéro", () => {
    const sans = { ...input, lastPrice: null };
    expect(v("dernier_prix", "1", sans)).toEqual([null, null]);
    expect([v("fifo", "20", sans)[1], v("fifo", "21", sans)]).toEqual(["55.00", [null, null]]);
    const trou = { baseline: null, lots: [{ date: "2026-01-02", quantity: "5", unitPrice: null }], lastPrice: null };
    expect([v("cump", "1", trou), v("fifo", "1", trou)]).toEqual([
      [null, null],
      [null, null],
    ]);
    expect([v("cump", "1", { ...trou, lastPrice: "7" }), v("fifo", "1", { ...trou, lastPrice: "7" })]).toEqual([
      ["7", "7.00"],
      ["7", "7.00"],
    ]);
    expect(v("cump", "2", { baseline: null, lots: [], lastPrice: "7" })).toEqual(["7", "14.00"]);
  });
  it("coût de sortie : les plus anciennes couches partent d'abord", () => {
    const s = (m: ValuationMethod, avant: string | null, sortie: string) =>
      exitUnitCost(m, avant, sortie, input)?.toDecimalPlaces(4).toString() ?? null;
    // 20 en stock (55 €) ; il en reste 17 (49 €) : 6 € pour 3, soit 2 €.
    expect(s("fifo", "20", "3")).toBe("2");
    // Il en reste 8 (5 × 4 + 3 × 3 = 29 €) : 26 € pour 12.
    expect(s("fifo", "20", "12")).toBe("2.1667");
    expect([s("fifo", "20", "20"), s("cump", "20", "3"), s("dernier_prix", "20", "3")]).toEqual(["2.75", "2.75", "5"]);
    expect([s("fifo", "8", "10"), s("fifo", null, "10"), s("fifo", "0", "10"), s("fifo", "20", "0")]).toEqual([
      "3.625",
      "5",
      "5",
      null,
    ]);
    expect([isValuationMethod("fifo"), isValuationMethod("lifo")]).toEqual([true, false]);
    expect(valuationLabel("cump")).toBe("Coût moyen pondéré (CUMP)");
  });
  it("somme exacte, même au-delà de 20 000 montants différents", () => {
    const s = new ExactSum().add("0.1").add("0.2").add("-0.05").add("+1").add("0.00001").addAbs("-2.5").addAbs("+1");
    expect(s.toDecimal().toString()).toBe("4.75001");
    const gros = new ExactSum();
    for (let i = 1; i <= 20_050; i++) gros.add(`${i}.01`);
    // 20 050 × 20 051 ÷ 2 + 20 050 × 0,01.
    expect(gros.toMoney().toFixed()).toBe("201011475.50");
    expect(new ExactSum().add("1.01").toDecimal().toString()).toBe("1.01");
  });
});

describe("familles de produits", () => {
  it("faute de frappe ramenée à la famille existante, jamais deux familles différentes", () => {
    const f = (x: string, ...l: (string | null)[]) => similarFamily(x, l);
    expect([f("boisson", "Boissons"), f("BOISONS", "Boissons"), f("Poissons", "Boissons")]).toEqual([
      "Boissons",
      "Boissons",
      null,
    ]);
    // Moins de cinq lettres : aucune faute permise. De cinq à sept : une ; dès huit : deux.
    expect([f("Vim", "Vin"), f("Viendes", "Viandes"), f("Viendas", "Viandes")]).toEqual([null, "Viandes", null]);
    expect([f("Surjelis", "Surgelés"), f("Condimants", "Condiments"), f("Comdimants", "Condiments")]).toEqual([
      null,
      "Condiments",
      "Condiments",
    ]);
    expect(f("Vins rosés", "Vins rouges")).toBeNull();
    expect(f("Fruits", "Fruits secs")).toBeNull();
    // La plus proche gagne, la première à égalité.
    expect(f("Condimants", "Comdimants", null, "Condimant")).toBe("Condimant");
    expect(f("Condimantz", "Condimente", "Condimants")).toBe("Condimants");
    expect(f(" ", "Vin")).toBeNull();
    expect([resolveFamily("  épicerie   fine ", []), resolveFamily("vin", ["Vins"]), resolveFamily(" ", [])]).toEqual([
      "Épicerie fine",
      "Vins",
      null,
    ]);
    expect(resolveFamily("x".repeat(80), [])).toHaveLength(60);
  });
});

describe("opérations de banque", () => {
  const facture = (o: Partial<InvoiceCandidate> = {}): InvoiceCandidate => ({
    ref: "f1",
    source: "pennylane_supplier",
    label: "Facture",
    number: null,
    amount: "120",
    date: "2026-03-10",
    dueDate: null,
    thirdParty: "Zorglub",
    ...o,
  });
  const tx = (o = {}) => ({ amount: "-120", date: "2026-03-10", label: "VIR", category: null, ...o });
  const trouve = (t: ReturnType<typeof tx>, f: InvoiceCandidate[], pris: string[] = []) => {
    const r = matchTransaction(t, f, [], new Set(pris));
    return r?.kind === "invoice" ? [r.invoice.ref, r.confidence] : r;
  };
  it("facture : sens, montant, date et preuve", () => {
    expect(trouve(tx(), [facture()])).toEqual(["f1", "probable"]);
    expect(trouve(tx({ label: "VIR ZORGLUB" }), [facture()])).toEqual(["f1", "sure"]);
    expect([trouve(tx({ date: "2026-03-05" }), [facture()]), trouve(tx({ date: "2026-03-04" }), [facture()])]).toEqual([
      ["f1", "probable"],
      null,
    ]);
    expect(trouve(tx(), [facture({ dueDate: "2026-03-13" })])).toEqual(["f1", "sure"]);
    expect(trouve(tx(), [facture({ dueDate: "2026-03-14" })])).toEqual(["f1", "probable"]);
    expect(trouve(tx({ amount: "120" }), [facture()])).toBeNull();
    expect(trouve(tx({ amount: "120" }), [facture({ source: "pennylane_customer" })])).toEqual(["f1", "probable"]);
    expect(trouve(tx(), [facture()], ["f1"])).toBeNull();
  });
  it("numéro de facture plus fort que le nom, plus proche à égalité, rien entre deux tiers", () => {
    const deux = [facture(), facture({ ref: "f2", number: "FA-20260310", thirdParty: "Autre" })];
    expect(trouve(tx({ label: "ZORGLUB FA-20260310" }), deux)).toEqual(["f2", "sure"]);
    expect(trouve(tx(), deux)).toBeNull();
    const loyers = [
      facture({ date: "2026-01-10" }),
      facture({ ref: "f2", date: "2026-03-01" }),
      facture({ ref: "f3", date: "2026-02-10" }),
    ];
    expect(trouve(tx(), loyers)).toEqual(["f2", "probable"]);
    expect(trouve(tx(), [loyers[0]!, facture({ ref: "f2", date: null })])).toBeNull();
  });
  it("ventes : carte de 1 à 4 jours avant, espèces jusqu'à 7 jours, commission de 3 % au plus", () => {
    const v = (
      date: string,
      amount: string,
      category = "ventes_cb",
      jours = [{ date: "2026-03-06", card: "1000", cash: "50" }],
    ) => {
      const r = matchTransaction(tx({ amount, date, category }), [], jours, new Set());
      return r?.kind === "sales" ? `${r.method} ${r.confidence} ${r.expected}` : null;
    };
    expect(["2026-03-06", "2026-03-07", "2026-03-10", "2026-03-11"].map((d) => v(d, "1000"))).toEqual([
      null,
      "card sure 1000.00",
      "card sure 1000.00",
      null,
    ]);
    expect(["970", "969.99", "1000.01"].map((a) => v("2026-03-07", a))).toEqual(["card probable 1000.00", null, null]);
    expect(["2026-03-05", "2026-03-06", "2026-03-13", "2026-03-14"].map((d) => v(d, "50", "ventes_especes"))).toEqual([
      null,
      "cash sure 50.00",
      "cash sure 50.00",
      null,
    ]);
    expect(v("2026-03-07", "49", "ventes_especes")).toBeNull();
    expect(v("2026-03-07", "1000", "loyer")).toBeNull();
    expect(v("2026-03-07", "0", "ventes_cb", [{ date: "2026-03-06", card: "0", cash: "0" }])).toBeNull();
  });
  it("catégorie de Pennylane, mots entiers et bon sens seulement", () => {
    const c = (categorie: string, amount = "-10") =>
      classifyTransaction({ label: "Loyer mars", amount, categories: [categorie] }, [
        { keyword: "loyer", direction: "out", category: "loyer" },
      ]);
    expect(c("Frais de paiement")).toEqual({ category: "frais_bancaires", source: "pennylane" });
    expect(c("Fournitures de bureau")).toEqual({ category: "loyer", source: "rule" });
    expect(c("Vente", "10")).toEqual({ category: "ventes_autres", source: "pennylane" });
    expect(c("Vente")).toEqual({ category: "loyer", source: "rule" });
    expect(c("Virement interne", "10").category).toBe("virement_interne");
    expect(c("Inconnue", "10")).toEqual({ category: null, source: null });
  });
  it("TVA : périodes dont l'échéance tombe dans la fenêtre, bornes comprises", () => {
    expect(vatPeriods("monthly", 24, "2026-02-24", "2026-03-24")).toEqual([
      { from: "2026-01-01", to: "2026-01-31", dueDate: "2026-02-24" },
      { from: "2026-02-01", to: "2026-02-28", dueDate: "2026-03-24" },
    ]);
    expect(vatPeriods("quarterly", 24, "2026-04-24", "2026-07-23")).toEqual([
      { from: "2026-01-01", to: "2026-03-31", dueDate: "2026-04-24" },
    ]);
    expect(vatPeriods("monthly", 31, "2026-02-01", "2026-02-28").map((p) => p.dueDate)).toEqual(["2026-02-28"]);
    expect(vatPeriods("quarterly", 24, "2026-01-01", "2026-12-31").map((p) => p.dueDate)).toEqual([
      "2026-01-24",
      "2026-04-24",
      "2026-07-24",
      "2026-10-24",
    ]);
    expect(netVat("100", "120.5")).toBe("-20.50");
  });
});

describe("visite de reprise", () => {
  const arret = (kind: string, from: string, n: number, part = "journee") =>
    Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));
  type Absences = Parameters<typeof returnVisitDue>[0];
  const due = (l: object[], o = {}) =>
    returnVisitDue(l as unknown as Absences, {
      today: "2026-06-01",
      since: "2020-01-01",
      lastVisit: null,
      nextVisit: null,
      ...o,
    });
  it("30 jours d'accident du travail, 60 jours de maladie, toute durée pour une maladie professionnelle", () => {
    // Du 1er au 30 avril : 30 jours, reprise le 1er mai, visite avant le 9.
    expect(due(arret("accident_travail", "2026-04-01", 30))).toEqual({ returnOn: "2026-05-01", before: "2026-05-09" });
    expect(due(arret("accident_travail", "2026-04-02", 29))).toBeNull();
    expect(due(arret("maladie", "2026-03-02", 60))).toEqual({ returnOn: "2026-05-01", before: "2026-05-09" });
    expect(due(arret("maladie", "2026-03-03", 59))).toBeNull();
    expect(due(arret("maladie_pro", "2026-04-30", 1))).toMatchObject({ returnOn: "2026-05-01" });
    expect(due(arret("maladie_pro", "2026-04-30", 1, "matin"))).toBeNull();
    expect(due(arret("conge_paye", "2026-03-01", 61))).toBeNull();
  });
  it("arrêts à trois jours l'un de l'autre réunis, repos posés après la fin comptés", () => {
    const deux = (reprise: string, n: number) => [
      ...arret("maladie", "2026-03-01", 30),
      ...arret("maladie", reprise, n),
    ];
    // Premier arrêt fini le 30 mars. Suite le 2 avril : réunis, 60 jours au 29 avril. Suite le 3 avril : séparés.
    expect(due(deux("2026-04-02", 28))).toMatchObject({ returnOn: "2026-04-30" });
    expect(due(deux("2026-04-03", 27))).toBeNull();
    const suite = [
      ...arret("maladie_pro", "2026-04-30", 1),
      ...arret("repos_hebdo", "2026-05-01", 2),
      ...arret("conge_paye", "2026-05-03", 1),
    ];
    expect(due(suite)).toMatchObject({ returnOn: "2026-05-04" });
  });
  it("retour lointain, autre contrat, visite déjà faite ou déjà prise", () => {
    const l = arret("maladie_pro", "2026-06-08", 1); // reprise le 9 juin
    expect([due(l)?.returnOn, due(l, { today: "2026-05-31" })]).toEqual(["2026-06-09", null]);
    expect([due(l, { since: "2026-06-09" }), due(l, { since: "2026-06-08" })?.returnOn]).toEqual([null, "2026-06-09"]);
    const long = arret("maladie_pro", "2026-01-01", 159); // du 1er janvier au 8 juin
    expect(due(long, { lastVisit: "2026-05-10" })).toBeNull(); // 30 jours avant la reprise
    expect(due(long, { lastVisit: "2026-05-09" })).not.toBeNull();
    expect(due(l, { lastVisit: "2026-06-08" })).not.toBeNull();
    expect(
      ["2026-06-08", "2026-06-09", "2026-06-17", "2026-06-18"].map((nextVisit) => due(l, { nextVisit }) === null),
    ).toEqual([false, true, true, false]);
  });
});

describe("autorisations de travail saisies", () => {
  const lire = (o: object) => workPermitsSchema.safeParse([o]);
  it("type obligatoire dès qu'un autre champ est rempli ; carte vide oubliée", () => {
    for (const o of [
      { number: "1" },
      { validFrom: "2026-01-01" },
      { expiry: "2026-01-01" },
      { authorizationDate: "2026-01-01" },
    ])
      expect(lire(o).success, JSON.stringify(o)).toBe(false);
    expect(lire({ type: " ", number: null }).data).toEqual([]);
    expect(lire({ pending: true }).data).toHaveLength(1);
    expect(lire({ type: "x" }).data).toEqual([
      { type: "x", number: null, validFrom: null, expiry: null, authorizationDate: null, pending: false },
    ]);
  });
  it("longueurs, dates et nombre de cartes", () => {
    const n = (type: number, number: number) => lire({ type: "t".repeat(type), number: "1".repeat(number) }).success;
    expect([n(160, 40), n(161, 40), n(160, 41)]).toEqual([true, false, false]);
    const d = (validFrom: string, expiry: string) => lire({ type: "x", validFrom, expiry }).success;
    expect([d("2026-01-02", "2026-01-02"), d("2026-01-02", "2026-01-01"), d("2026-02-30", "2027-01-01")]).toEqual([
      true,
      false,
      false,
    ]);
    const cartes = (k: number) => workPermitsSchema.safeParse(Array(k).fill({ type: "x" })).success;
    expect([cartes(10), cartes(11)]).toEqual([true, false]);
  });
});

describe("comparaison des restaurants", () => {
  const fig = (value: string | null, o: Partial<Figure> = {}): Figure =>
    ({
      key: "k",
      label: "Achats",
      value,
      unit: "EUR",
      status: "estimated",
      reliability: "high",
      formula: "f",
      sources: ["s"],
      evidence: [],
      warnings: [],
      isDemo: false,
      ...o,
    }) as Figure;
  const ligne = (name: string, o: Record<string, string | null>, r: Partial<ComparisonRow> = {}): ComparisonRow => ({
    establishmentId: name,
    name,
    revenue: fig("1000"),
    figures: Object.fromEntries(
      ["foodCost", "purchases", "losses", "lossRate", "stockGap", "supplierGaps", "pendingCredits"].map((k) => [
        k,
        fig(o[k] ?? null),
      ]),
    ) as ComparisonRow["figures"],
    stockGapPeriod: null,
    ...r,
  });
  it("classement : ratio matière, pertes, écart en valeur absolue, puis nom", () => {
    const r = rankEstablishments([
      ligne("sans", { lossRate: "0" }),
      ligne("tard", { foodCost: "1" }, { salesLateSince: "2026-01-01" }),
      ligne("incomplet", { foodCost: "1" }, { purchasesIncomplete: true }),
      ligne("d", { foodCost: "30", lossRate: "1", stockGap: "-5" }),
      ligne("c", { foodCost: "30", lossRate: "1", stockGap: "4" }),
      ligne("b", { foodCost: "30", lossRate: "1", stockGap: "4" }),
      ligne("a", { foodCost: "30", lossRate: "0.5" }),
      ligne("e", { foodCost: "9" }),
    ]);
    expect(r.map((x) => [x.name, x.rank])).toEqual([
      ["e", 1],
      ["a", 2],
      ["b", 3],
      ["c", 4],
      ["d", 5],
      ["sans", null],
      ["incomplet", null],
      ["tard", null],
    ]);
  });
  it("meilleur et moins bon : jamais sur un montant qui suit la taille, écarts en valeur absolue", () => {
    const f = comparisonFlags([
      ligne("a", { purchases: "1", stockGap: "-9", foodCost: "30" }),
      ligne("b", { purchases: "2", stockGap: "3", foodCost: "20" }, { purchasesIncomplete: true }),
    ]);
    expect(f.purchases.size).toBe(0);
    expect(f.stockGap.get("a")).not.toBe(f.stockGap.get("b"));
    expect(f.stockGap.size).toBe(2);
    expect(f.foodCost.size).toBe(0);
  });
  it("part du chiffre d'affaires et évolution d'une semaine", () => {
    const p = (a: string | null, r: string | null, o = {}) => shareOfRevenue("k", "Part", fig(a, o), fig(r));
    // 12,25 ÷ 100 = 12,25 %, arrondi au-dessus.
    expect(p("12.25", "100")).toMatchObject({
      value: "12.3",
      status: "estimated",
      reliability: "medium",
      warnings: [],
    });
    expect(p("1", "100", { reliability: "low" }).reliability).toBe("low");
    for (const x of [p("1", "0"), p("1", null), p(null, "5")])
      expect(x).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect([p("1", "0").warnings[0], p(null, "5").warnings[0]]).toEqual([
      "Chiffre d'affaires de la période inconnu (caisse non reliée ou ventes non importées).",
      "Achats : donnée manquante.",
    ]);
    const e = (a: string | null, b: string | null, o = {}) => weekChange(fig(a), fig(b, o));
    expect([
      e("112.5", "100"),
      e("88", "100"),
      e("100", "100"),
      e("0", "0"),
      e(null, "1"),
      e("1", "2", { formula: "g" }),
    ]).toEqual([" (+13 % sur une semaine)", " (−12 % sur une semaine)", " (0 % sur une semaine)", "", "", ""]);
    expect(figureText(null)).toBe("Donnée manquante");
    expect([
      figureText(fig("-3.5", { unit: "percent" })),
      figureText(fig("4", { unit: "count" as Figure["unit"] })),
    ]).toEqual(["−3,5 %", "4"]);
  });
  it("résumé du lundi : huit lignes au plus, le reste compté", () => {
    const texte = (n: number, o: Partial<DigestInput> = {}) =>
      weeklyDigestText(
        {
          organizationName: "Fictif",
          week: { from: "2026-12-14", to: "2026-12-20" },
          establishments: [],
          supplierGaps: Array.from({ length: n }, (_, i) => ({
            establishmentName: "R",
            supplierName: `F${i}`,
            summary: "écart",
            overchargedHt: i ? "0" : "5",
          })),
          priceRises: Array.from({ length: n }, (_, i) => ({
            establishmentName: "R",
            itemName: `P${i}`,
            pct: "4.5",
            supplier: i ? null : "F",
          })),
          credits: null,
          link: null,
          ...o,
        },
        "Léa",
      ).text;
    expect(texte(8)).not.toContain("- et ");
    expect(texte(9).match(/- et 1 autre\./g)).toHaveLength(2);
    expect(texte(10).match(/- et 2 autres\./g)).toHaveLength(2);
    expect(texte(9)).toContain("F7 : écart\n");
    expect(texte(9)).not.toContain("F8");
    expect(texte(1)).toMatch(/F0 : écart \(5,00\s€ HT à réclamer\)/);
    expect(texte(1)).toContain("- P0 : +4,5 % chez F (R)");
    expect(texte(0)).toContain("Aucun écart non traité");
    expect(texte(0)).toContain("- Donnée manquante.");
    const avoir = (count: number, waitingOver7Days: number) =>
      texte(0, { credits: { count, totalHt: "9", waitingOver7Days } });
    expect(avoir(0, 0)).toContain("Aucune demande d'avoir");
    expect(avoir(1, 0)).toMatch(/- 1 demande en attente pour 9,00\s€ HT\.\n/);
    expect(avoir(2, 1)).toContain("2 demandes en attente");
    expect(avoir(2, 1)).toContain("dont 1 sans réponse");
  });
  it("inventaire exporté : produits sans prix comptés, jamais mis à zéro", () => {
    const l = (name: string, value: string | null) => ({
      name,
      unit: "kg",
      category: "food",
      zone: null,
      quantity: "2",
      unitCost: value,
      value,
    });
    const x = (...lines: ReturnType<typeof l>[]) =>
      inventoryExport({ countDate: "2026-12-31", label: null, validatedAt: null }, "Bistrot Fictif", lines);
    const total = (t: ReturnType<typeof x>) => t.rows.at(-1)!.at(-1);
    expect(
      x(l("Riz", "3"), l("Ail", "4"))
        .rows.slice(0, 2)
        .map((r) => r[0]),
    ).toEqual(["Ail", "Riz"]);
    expect(total(x(l("Riz", "3"), l("Ail", null)))).toBe("3");
    expect(x(l("Riz", "3"), l("Ail", null)).note).toContain("1 produit compté n'a pas de prix connu : sa valeur");
    expect(x(l("Riz", null), l("Ail", null), l("Sel", "1")).note).toContain(
      "2 produits comptés n'ont pas de prix connu : leur valeur",
    );
    expect(total(x(l("Riz", null)))).toBe("Donnée manquante");
    expect(x(l("Riz", "3")).note).not.toContain("prix connu");
  });
});
