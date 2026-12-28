import { describe, expect, it } from "vitest";
import {
  BANK_CATEGORIES,
  addMonths,
  bankCategoryLabel,
  categorize,
  invoicesByAmount,
  isBankCategory,
  matchScore,
  occurrences,
  projectBalance,
} from "@/lib/bank/rules";
import { MAX_STATEMENT_BYTES } from "@/lib/bank/statement";
import { queryTickets, supplierPriceStats, type Ticket } from "@/lib/finance";
import { parseLever } from "@/lib/finance/forecast";
import { fiscalYearToDate } from "@/lib/finance/profit";
import { weeklyLines, weeklyScore, haccpWeeklyText } from "@/lib/haccp/weekly";
import { packInItemUnit } from "@/lib/purchasing/file-unit";
import { amountInCurrentPack, namePackSize, orderPack, packCountFromName } from "@/lib/purchasing/pack-count";
import { closeNames, searchRank } from "@/lib/purchasing/product-search";
import { invoiceLineMatcher, linkKey, looksLikeProduct, priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import {
  currentWorkPermit,
  employeeWorkPermits,
  parseWorkPermitsField,
  workPermitPending,
} from "@/lib/team/work-permits";

/** Banque, achats et petites règles, à chaque limite. Données fictives, attendus calculés à la main. */
describe("banque", () => {
  it("catégories, et taille du relevé accepté", () => {
    expect([isBankCategory("loyer"), isBankCategory("inconnue")]).toEqual([true, false]);
    expect([bankCategoryLabel("loyer"), bankCategoryLabel("vieille"), bankCategoryLabel(null)]).toEqual([
      "Loyer et charges locatives",
      "vieille",
      "À classer",
    ]);
    expect(new Set(BANK_CATEGORIES.map((c) => c.code)).size).toBe(BANK_CATEGORIES.length);
    expect(MAX_STATEMENT_BYTES).toBe(5_242_880);
  });
  it("règle la plus longue d'abord, dans le bon sens ; mot court seulement au début d'un mot", () => {
    const r = [
      { keyword: "carte", direction: "any", category: "autre" },
      { keyword: "remise carte", direction: "in", category: "ventes_cb" },
      { keyword: "eau", direction: "out", category: "energie" },
      { keyword: "gaz", direction: "out", category: "gaz" },
      { keyword: "", direction: "any", category: "vide" },
    ];
    const c = (label: string, amount: string) => categorize(label, amount, r);
    expect([c("REMISE  CARTE 12", "10"), c("Remise carte", "-10"), c("Carte", "10")]).toEqual([
      "ventes_cb",
      "autre",
      "autre",
    ]);
    expect([c("BUREAU VALLEE", "-5"), c("Eau de Paris", "-5"), c("Bureau eau", "-5"), c("Eau", "5")]).toEqual([
      null,
      "energie",
      "energie",
      null,
    ]);
    expect(c("PRLV 2gaz", "-1")).toBe("gaz");
  });
  it("facture : montant exact, date, puis nom ou numéro", () => {
    const inv = { totalTtc: "120", kind: "invoice", invoiceDate: "2026-03-10", dueDate: null, supplier: "Zorglub" };
    const n = (bookingDate: string, o = {}, tx = {}) =>
      matchScore({ amount: "-120.00", bookingDate, label: "VIR", ...tx }, { ...inv, ...o });
    expect(
      ["2026-03-04", "2026-03-05", "2026-03-07", "2026-03-13", "2026-03-14", "2026-03-25"].map((d) => n(d)),
    ).toEqual([0, 60, 70, 70, 60, 60]);
    // 10 mars + 90 jours = 8 juin.
    expect(["2026-03-26", "2026-06-08", "2026-06-09"].map((d) => n(d))).toEqual([50, 50, 30]);
    expect(n("2026-03-10", {}, { label: "VIR ZORGLUB" })).toBe(100);
    expect(n("2026-04-10", { dueDate: "2026-04-10" })).toBe(70);
    expect([
      n("2026-03-10", {}, { amount: "120" }),
      n("2026-03-10", { kind: "credit_note" }, { amount: "120" }),
    ]).toEqual([0, 70]);
    const parMontant = invoicesByAmount([inv, { ...inv, totalTtc: "120.00" }, { ...inv, totalTtc: "9" }]);
    expect([parMontant("-120").length, parMontant("-9").length, parMontant("9").length]).toEqual([2, 1, 0]);
  });
  it("échéances : fin de mois gardée, bornes comprises", () => {
    expect([addMonths("2026-01-31", 1), addMonths("2026-12-31", 2), addMonths("2026-02-28", 1, 31)]).toEqual([
      "2026-02-28",
      "2027-02-28",
      "2026-03-31",
    ]);
    const o = (recurrence: string, endDate: string | null = null, from = "2026-01-31", to = "2026-04-30") =>
      occurrences({ startDate: "2026-01-31", recurrence, endDate }, from, to);
    expect(o("monthly")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(o("monthly", "2026-03-31", "2026-02-01")).toEqual(["2026-02-28", "2026-03-31"]);
    expect(o("quarterly")).toEqual(["2026-01-31", "2026-04-30"]);
    expect(o("weekly", "2026-02-14")).toEqual(["2026-01-31", "2026-02-07", "2026-02-14"]);
    expect([o("once"), o("once", null, "2026-02-01")]).toEqual([["2026-01-31"], []]);
  });
  it("solde prévu jour par jour, le premier plus bas retenu", () => {
    const f = (date: string, amount: string) => ({ date, amount, label: "", kind: "prevu" as const });
    const r = projectBalance("100", "2026-01-01", 3, [
      f("2025-12-01", "-30"),
      f("2026-01-02", "10"),
      f("2026-01-03", "-10"),
      f("2026-01-04", "-99"),
    ]);
    expect(r.series.map((x) => [x.balance, x.delta])).toEqual([
      ["70.00", "-30.00"],
      ["80.00", "10.00"],
      ["70.00", "-10.00"],
    ]);
    expect([r.end, r.low]).toEqual(["70.00", { date: "2026-01-01", balance: "70.00" }]);
    expect(projectBalance("5", "2026-01-01", 0, []).low).toEqual({ date: "2026-01-01", balance: "5.00" });
  });
});

describe("colis et prix d'achat", () => {
  it("nombre d'unités lu dans le nom", () => {
    const l: [string, number | null][] = [
      ["Coca 6x33cl", 6],
      ["Eau gazeuse 50clx20", 20],
      ["Œufs x 30", 30],
      ["Pain 2x12x25g", 24],
      ["Carton de 20", 20],
      ["Gants par 100", 100],
      ["Eau 1x1L", null],
      ["Gants x1", null],
      ["Caisse de 1", null],
      ["Serviette 40x40", null],
      ["Film 45 x 300 m", null],
      ["Jus de 3 agrumes", null],
      ["Sac de 25 kg", null],
      ["Inox 18", null],
    ];
    for (const [nom, n] of l) expect(packCountFromName(nom), nom).toBe(n);
    expect(packCountFromName(null, "Riz", "Coca 6x33cl", "Œufs x 30")).toBe(6);
  });
  it("colis de l'offre, puis de la fiche, puis du nom", () => {
    const fiche = { name: "Coca 6x33cl", unit: "bouteille", packSize: null, packLabel: null };
    expect(namePackSize(fiche)).toBe("6.0000");
    expect([namePackSize({ ...fiche, unit: "kg" }), namePackSize({ ...fiche, packSize: "4" })]).toEqual([null, null]);
    expect(orderPack(fiche)).toEqual({ size: "6.0000", label: "Pack" });
    expect(orderPack({ ...fiche, name: "Coca" })).toEqual({ size: null, label: null });
    expect(orderPack({ ...fiche, packSize: "24" })).toEqual({ size: "24", label: "Colis" });
    expect(orderPack({ ...fiche, packSize: "24" }, { packSize: "12", packLabel: null }).size).toBe("12");
    const q = (packs: string | null, packSize: string | null, quantity: string, size: string | null) =>
      amountInCurrentPack({ packs, packSize, quantity }, size).toString();
    expect([
      q("2", "12", "24", "12"),
      q("2", "12", "24", "6"),
      q(null, null, "25", "12"),
      q("2", "12", "24", null),
    ]).toEqual(["2", "4", "3", "24"]);
  });
  it("colis du fichier contre colis de la fiche : le dernier prix départage", () => {
    const fiche = (packSize: string | null) => ({ name: "Lait", unit: "L", packSize });
    const p = (prix: string, ancien: string | null, taille: string | null = "12") =>
      packInItemUnit(prix, "Carton 6x1L", fiche(taille), ancien);
    expect(p("6", null, "6")).toEqual({ size: "6", doubt: false });
    // 6 € le carton : 1 € le litre par 6, 0,50 € par 12.
    expect(p("6", "1")).toEqual({ size: "6", doubt: false });
    expect(p("6", "0.5")).toEqual({ size: "12", doubt: false });
    expect(p("6", "9")).toEqual({ size: "6", doubt: true });
    expect([p("6", null, null), p("6", "1", null), p("6", "9", null)]).toEqual([
      { size: "6", doubt: false },
      { size: "6", doubt: false },
      { size: "6", doubt: true },
    ]);
    expect(packInItemUnit("6", "L", fiche("0"), null)).toBeNull();
    expect(packInItemUnit("6", "L", fiche("12"), null)).toEqual({ size: "12", doubt: false });
  });
  it("ligne de facture ramenée à l'unité de stock", () => {
    const l = (o = {}) => ({ label: "Farine", quantity: "2", unit: "kg", unitPriceHt: "3", lineHt: null, ...o });
    const kg = { unit: "kg", packSize: null };
    const p = (o = {}, item: typeof kg | { unit: string; packSize: string } = kg) => priceInStockUnit(l(o), item);
    expect(p()).toEqual({ quantity: "2", unitPriceHt: "3" });
    expect(p({ lineHt: "5" })).toEqual({ quantity: "2", unitPriceHt: "2.5" });
    expect(p({ quantity: "500", unit: "g", lineHt: "2" })).toEqual({ quantity: "0.5", unitPriceHt: "4" });
    expect(p({ quantity: null })).toEqual({ quantity: "1", unitPriceHt: "3" });
    expect(p({ quantity: "0", unit: "g" })).toEqual({ quantity: "0.001", unitPriceHt: "3000" });
    expect(p({ unitPriceHt: "0" })).toEqual({ quantity: "2", unitPriceHt: "0" });
    expect(p({ quantity: "3", lineHt: "10" })).toMatchObject({ unitPriceHt: "3.333333" });
    const motif = (o = {}) => {
      const r = p(o);
      return "why" in r ? r.why : null;
    };
    expect(motif({ quantity: null, unitPriceHt: null })).toContain("quantité et prix illisibles");
    expect(motif({ quantity: null, unitPriceHt: "-1" })).toContain("quantité et prix illisibles");
    expect(motif({ unitPriceHt: null })).toBe("montant illisible");
    expect(motif({ lineHt: "-1" })).toBe("montant illisible");
    expect(motif({ unit: "L" })).toContain("non convertible");
    expect(motif({ quantity: "1000000000000000" })).toBe("quantité ou prix hors limites");
    expect(motif({ quantity: "1", lineHt: "10000000000000" })).toBe("quantité ou prix hors limites");
    expect(motif({ quantity: "1", lineHt: "9999999999999" })).toBeNull();
    expect(motif({ quantity: null, unitPriceHt: "10000000000000" })).toBe("quantité ou prix hors limites");
  });
  it("article relié : confirmé, par référence, par ressemblance ; jamais une charge", () => {
    const item = (id: string, name: string, references: string[] = []) => ({
      id,
      name,
      unit: "kg",
      packSize: null,
      aliases: [],
      references,
    });
    const items = [
      item("a", "Farine de blé T55", ["AB-12"]),
      item("b", "Beurre doux", ["X1"]),
      item("c", "Sel", ["ZZ9"]),
      item("d", "Sel fin", ["ZZ9"]),
    ];
    const links = new Map<string, string | null>([
      [linkKey("Zorglub", "Truc"), "b"],
      [linkKey("Zorglub", "Sac"), null],
      [linkKey("Zorglub", "Vieux"), "parti"],
    ]);
    const m = invoiceLineMatcher(items, links);
    const r = (label: string, reference: string | null = null) => m({ label, reference, quantity: "1" }, "Zorglub");
    expect(r("Truc")).toEqual({ kind: "lie", itemId: "b", method: "confirme", score: 1 });
    expect(r("Sac")).toEqual({ kind: "ignore" });
    expect(r("Vieux")).toEqual({ kind: "a_confirmer", suggestions: [] });
    expect(r("Article mystère", "ab 12")).toEqual({ kind: "lie", itemId: "a", method: "reference", score: 1 });
    // Référence de deux signes, ou portée par deux articles : elle ne décide rien.
    expect([r("Article mystère", "X1").kind, r("Article mystère", "ZZ9").kind]).toEqual(["a_confirmer", "a_confirmer"]);
    expect(r("BEURRE DOUX")).toMatchObject({ kind: "lie", itemId: "b", method: "libelle", score: 1 });
    expect(r("Frais de port")).toEqual({ kind: "ignore" });
    expect(["Saumon frais", "Port-Salut", "Thé"].map(looksLikeProduct)).toEqual([true, true, true]);
    expect(["Port", "Consigne fût", "Frais", "12", "ab"].map(looksLikeProduct)).toEqual(Array(5).fill(false));
  });
  it("comparatif : prix ex æquo, écart moyen et économies", () => {
    const p = (prices: [string, string][], lastPaidSupplierId: string | null = null, saving: string | null = null) => ({
      prices: prices.map(([supplierId, normalized]) => ({ supplierId, normalized })),
      lastPaidSupplierId,
      saving,
    });
    const r = supplierPriceStats([
      p(
        [
          ["x", "10"],
          ["y", "12"],
        ],
        "y",
        "4.50",
      ),
      p(
        [
          ["x", "5"],
          ["y", "5"],
        ],
        "y",
        "0",
      ),
      p(
        [
          ["x", "0"],
          ["y", "3"],
        ],
        null,
        "9",
      ),
      p([["x", "1"]], "x", "100"),
    ]);
    const lu = (id: string) => {
      const s = r.get(id)!;
      return [s.compared, s.cheapest, s.avgGapPct?.toString(), s.saving.toFixed(), s.savingProducts];
    };
    expect(lu("x")).toEqual([3, 3, "0", "0.00", 0]);
    // 20 % sur un produit, 0 % sur l'autre : 10 % ; le produit à 0 € ne compte pas dans l'écart.
    expect(lu("y")).toEqual([3, 1, "10", "4.50", 1]);
  });
  it("recherche : autres façons d'écrire, fautes de frappe selon la longueur", () => {
    const rang = (nom: string, q: string) => searchRank(nom, null, q);
    expect([
      rang("Tomates cerises", "tomate"),
      rang("Sauce tomate", "tomates"),
      rang("Riz", "tomate"),
      rang("Riz", " "),
    ]).toEqual([0, 1, null, 0]);
    expect(rang("Noix de Saint-Jacques", "st jacques")).toBe(1);
    expect(rang("Pommes de terre", "pdt")).toBe(1);
    expect(rang("Chou-fleur", "choufleur")).toBe(1);
    expect(rang("Riz long", "riz lon")).toBe(0);
    expect(searchRank("Riz", "Zorglub", "zorg")).toBe(1);
    const noms = ["Mozzarella", "Parmesan", "Haricot vert", "Raie", "Mousse"];
    const proche = (q: string) => [...(closeNames(noms, q) ?? [])];
    expect([proche("mozarella"), proche("parmezan"), proche("aricot"), proche("lait"), proche("zzzzzz")]).toEqual([
      ["Mozzarella"],
      ["Parmesan"],
      ["Haricot vert"],
      [],
      [],
    ]);
  });
});

describe("petites règles", () => {
  it("levier : bornes comprises, deux décimales au plus", () => {
    const v = (k: Parameters<typeof parseLever>[0], s: string | null) => parseLever(k, s)?.toString() ?? null;
    expect([
      v("pricePct", "+3 %"),
      v("pricePct", "-90"),
      v("pricePct", "300"),
      v("pricePct", " "),
      v("pricePct", null),
    ]).toEqual(["3", "-90", "300", null, null]);
    expect([v("fixedDeltaHt", "1 500 €"), v("foodCostPct", "0"), v("coversPct", "-100")]).toEqual([
      "1500",
      "0",
      "-100",
    ]);
    for (const [k, s] of [
      ["pricePct", "-90.01"],
      ["pricePct", "300.01"],
      ["foodCostPct", "-1"],
      ["foodCostPct", "101"],
      ["payrollPct", "-101"],
      ["fixedDeltaHt", "10000001"],
    ] as const)
      expect(() => parseLever(k, s), `${k} ${s}`).toThrow("entre");
    expect(() => parseLever("pricePct", "1.234")).toThrow("nombre invalide");
  });
  it("exercice en cours : le mois après la clôture", () => {
    const d = (to: string, fin: number | null) => fiscalYearToDate(to, fin).from;
    expect([d("2026-06-30", 6), d("2026-07-01", 6), d("2026-12-31", 12), d("2026-01-01", null)]).toEqual([
      "2025-07-01",
      "2026-07-01",
      "2026-01-01",
      "2026-01-01",
    ]);
    expect([d("2026-02-10", 1), d("2026-01-31", 1), d("2026-05-05", 13), d("2026-05-05", 0)]).toEqual([
      "2026-02-01",
      "2025-02-01",
      "2026-01-01",
      "2026-01-01",
    ]);
  });
  it("titre de séjour : celui qui expire le plus tard parmi les reçus", () => {
    const t = (type: string | null, expiry: string | null, o = {}) => ({
      type,
      expiry,
      number: null,
      validFrom: null,
      authorizationDate: null,
      pending: false,
      ...o,
    });
    const choisi = (...l: ReturnType<typeof t>[]) => currentWorkPermit(l)?.type ?? null;
    expect(choisi(t("a", "2026-01-01"), t("b", "2027-01-01"))).toBe("b");
    expect([choisi(t("a", "2027-01-01"), t("b", null)), choisi(t("b", null), t("a", "2027-01-01"))]).toEqual([
      "b",
      "b",
    ]);
    expect(choisi(t("a", "2026-01-01"), t("b", "2027-01-01", { pending: true }))).toBe("a");
    expect([choisi(t("p", null, { pending: true })), choisi(t(null, "2027-01-01")), choisi()]).toEqual([
      "p",
      null,
      null,
    ]);
    const attend = t("p", null, { pending: true });
    const attente = (...l: ReturnType<typeof t>[]) => workPermitPending(l, "2026-06-15");
    expect([
      attente(),
      attente(attend),
      attente(attend, t("a", "2026-06-15")),
      attente(attend, t("a", "2026-06-14")),
    ]).toEqual([false, true, false, true]);
    expect(attente(attend, t("a", null, { validFrom: "2026-06-16" }))).toBe(true);
    expect(attente(attend, t("a", null, { validFrom: "2026-06-15" }))).toBe(false);
    const ancien = { workPermitType: null, workPermitNumber: null, workPermitExpiry: null };
    expect(employeeWorkPermits(ancien)).toEqual([]);
    for (const o of [{ workPermitType: "a" }, { workPermitNumber: "1" }, { workPermitExpiry: "2027-01-01" }])
      expect(employeeWorkPermits({ ...ancien, ...o })).toHaveLength(1);
    expect(employeeWorkPermits({ ...ancien, workPermitType: "z", workPermits: [t("a", null)] })[0]!.type).toBe("a");
    expect([null, "[1]", "{}", "{"].map(parseWorkPermitsField)).toEqual([undefined, [1], [], []]);
  });
  it("tickets : quatre tris, recherche, pages", () => {
    const t = (ticketRef: string, ttc: string, discountTtc: string | null = null, compTtc: string | null = null) =>
      ({
        ticketRef,
        ttc,
        discountTtc,
        compTtc,
        flags: [],
        lines: [{ product: `Plat ${ticketRef}`, productCode: null }],
      }) as unknown as Ticket;
    const l = [t("A", "10", "1", "1"), t("B", "30", "3"), t("C", "20", null, "5")];
    const refs = (q: Parameters<typeof queryTickets>[1]) =>
      queryTickets(l, q)
        .rows.map((x) => x.ticketRef)
        .join("");
    expect([refs({}), refs({ sort: "amount_desc" }), refs({ sort: "amount_asc" }), refs({ sort: "discount" })]).toEqual(
      ["ABC", "BCA", "ACB", "CBA"],
    );
    expect([refs({ search: "plat b" }), refs({ search: "c" }), refs({ search: "zzz" })]).toEqual(["B", "C", ""]);
    expect(queryTickets(l, { pageSize: 2, page: 2 })).toMatchObject({
      total: 3,
      page: 2,
      pages: 2,
      rows: [{ ticketRef: "C" }],
    });
    expect(queryTickets(l, { pageSize: 0, page: 9 })).toMatchObject({ page: 3, pages: 3, pageSize: 1 });
    expect(queryTickets(l, { pageSize: 999, page: 0 })).toMatchObject({ page: 1, pages: 1, pageSize: 200 });
    expect(queryTickets([], {})).toMatchObject({ total: 0, page: 1, pages: 1, pageSize: 50 });
  });
  it("point HACCP de la semaine : un relevé de trop ne compense pas un oubli", () => {
    const c = (done: number, expected: number | null) => ({ done, expected });
    const jour = (day: string, open = true) => ({ day, open });
    const grid = {
      days: [jour("2026-12-14"), jour("2026-12-15"), jour("2026-12-16", false)],
      rows: [
        { label: "Frigos", cells: [c(3, 2), c(1, 2), c(0, 2)] },
        { label: "Réceptions", cells: [c(1, null), c(2, 0), c(9, null)] },
        { label: "Huiles", cells: [c(0, null), c(0, 0), c(4, null)] },
      ],
    } as unknown as Parameters<typeof weeklyLines>[0];
    expect(weeklyLines(grid)).toEqual({
      lines: [
        { label: "Frigos", done: 3, expected: 4 },
        { label: "Réceptions", done: 3, expected: null },
      ],
      done: 3,
      expected: 4,
      missedDays: ["2026-12-15"],
      closedDays: 1,
    });
    expect([weeklyScore(0, 0), weeklyScore(0, 1), weeklyScore(199, 200), weeklyScore(1, 1)]).toEqual([
      null,
      0,
      99,
      100,
    ]);
    const plein = { ...grid, rows: [{ label: "Frigos", cells: [c(2, 2), c(2, 2), c(0, 2)] }] } as typeof grid;
    const objet = (grids: (typeof grid)[], unread: string[] = []) =>
      haccpWeeklyText({
        organizationName: "Fictif",
        week: { from: "2026-12-14", to: "2026-12-20" },
        establishments: grids.map((g, i) => ({ name: `R${i}`, grid: g })),
        unread,
        link: null,
      }).subject;
    expect([objet([plein]), objet([plein, grid]), objet([plein], ["R9"]), objet([])]).toEqual([
      "HACCP : tout est fait la semaine dernière",
      "HACCP : 75 % fait la semaine dernière",
      "HACCP : votre semaine du lun. 14/12 au dim. 20/12",
      "HACCP : votre semaine du lun. 14/12 au dim. 20/12",
    ]);
  });
});
