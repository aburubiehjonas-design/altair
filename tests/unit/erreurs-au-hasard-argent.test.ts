/** Masse salariale, tickets de caisse et export des mercuriales, vérifiés endroit par endroit. Données fictives, attendus à la main. */
import { describe, expect, it } from "vitest";
import { buildTickets, computePayrollEstimate, D, queryTickets, type DetailLineInput } from "@/lib/finance";
import type { PayrollDayInput, PayrollEstimateInput } from "@/lib/finance/payroll-cost-commun";
import { buildMercurialeExport, parseExportRequest, type ExportOfferRow } from "@/lib/purchasing/mercuriale-export";

describe("masse salariale estimée", () => {
  const jour = (date: string, minutes: number, o: Partial<PayrollDayInput> = {}): PayrollDayInput => ({
    establishmentId: "A",
    employeeId: "ana",
    date,
    minutes,
    method: "validated",
    rate: "10",
    rateMethod: "hourly" as PayrollDayInput["rateMethod"],
    contractWeeklyMinutes: 2100,
    ...o,
  });
  // Du lundi 2 au samedi 7 novembre : six jours de 7 h, 42 h avant le dimanche 8.
  const semaine = (o: Partial<PayrollDayInput> = {}) =>
    ["02", "03", "04", "05", "06", "07"].map((d) => jour(`2026-11-${d}`, 420, o));
  const estime = (o: Partial<PayrollEstimateInput>) =>
    computePayrollEstimate({
      period: { from: "2026-11-08", to: "2026-11-08" },
      establishmentIds: ["A"],
      days: [],
      versions: [{ establishmentId: "A", effectiveFrom: "2026-01-01", employerChargePct: "50", sourceNote: null }],
      payrollCharges: [],
      notes: [],
      paidLeavePct: "0",
      withDetail: false,
      isDemo: false,
      ...o,
    });
  const lu = (o: Partial<PayrollEstimateInput>) => {
    const r = estime(o);
    const a = r.byEstablishment.find((x) => x.establishmentId === "A")!;
    return [Number(a.grossHt.value), Number(a.loadedHt.value), a.overtime.ot20, a.overtime.ot50];
  };
  const dimanche = jour("2026-11-08", 60);

  it("43e heure de la semaine : +20 %, même si les six premiers jours sont hors de la période", () => {
    // 1 h à 10 € + 20 % = 12 € brut, 18 € chargé à 50 %.
    expect(lu({ days: [dimanche], contextDays: semaine() })).toEqual([12, 18, 60, 0]);
    expect(lu({ days: [dimanche] })).toEqual([10, 15, 0, 0]);
    expect(lu({ days: [dimanche], contextDays: semaine().slice(1) })).toEqual([11, 16.5, 0, 0]);
  });
  it("heures faites ailleurs dans la même société : elles comptent dans le seuil ; dans une autre, non", () => {
    const ailleurs = semaine({ establishmentId: "B" });
    const meme = { companyOf: { A: "S", B: "S" }, siblingDays: ailleurs };
    expect(lu({ days: [dimanche], ...meme })).toEqual([12, 18, 60, 0]);
    expect(lu({ days: [{ ...dimanche, method: "planning" }], ...meme })).toEqual([12, 18, 60, 0]);
    expect(lu({ days: [dimanche], ...meme, companyOf: { A: "S", B: "T" } })).toEqual([10, 15, 0, 0]);
    expect(lu({ days: [dimanche], siblingDays: ailleurs })).toEqual([10, 15, 0, 0]);
    // Un planning ailleurs, non pointé, ne déplace pas le seuil.
    expect(
      lu({ days: [dimanche], ...meme, siblingDays: semaine({ establishmentId: "B", method: "planning" }) }),
    ).toEqual([10, 15, 0, 0]);
  });
  it("le même jour dans deux restaurants : la majoration se partage au prorata", () => {
    const r = lu({
      days: [dimanche],
      companyOf: { A: "S", B: "S" },
      siblingDays: [...semaine({ establishmentId: "B" }), { ...dimanche, establishmentId: "B" }],
    });
    // 43e heure à +20 %, 44e à +50 % : la moitié de 7 € pour chaque restaurant.
    expect(r).toEqual([13.5, 20.25, 30, 30]);
  });
  it("deux salariés le même jour : une seule charge, égale à la somme", () => {
    const r = estime({ days: [dimanche, { ...dimanche, employeeId: "bob" }], contextDays: semaine() });
    expect(r.expenses.map((e) => [e.periodStart, e.periodEnd, Number(e.amountHt)])).toEqual([
      ["2026-11-08", "2026-11-08", 33],
    ]);
  });
  it("forfait en jours : jamais majoré ; sans coefficient : brut seul, repas compris", () => {
    expect(lu({ days: [{ ...dimanche, flatRate: true }], contextDays: semaine() })).toEqual([10, 15, 0, 0]);
    const sans = estime({
      days: [dimanche],
      versions: [],
      bonuses: [{ establishmentId: "A", employeeId: "ana", date: "2026-11-08", amountGross: "4", kind: "repas" }],
    });
    expect([Number(sans.grossHt.value), sans.loadedHt.value, sans.injected]).toEqual([10, null, false]);
  });
});

describe("tickets de caisse", () => {
  let n = 0;
  const ligne = (x: Partial<DetailLineInput> = {}): DetailLineInput => ({
    id: `l${++n}`,
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T1",
    amountHt: "10.00",
    vatRate: "0.1000",
    vatAmount: "1.00",
    amountTtc: "11.00",
    covers: null,
    paymentMethod: null,
    status: "real_unvalidated",
    batchId: "b1",
    formatVersion: 2,
    ...x,
  });
  const un = (...x: Partial<DetailLineInput>[]) => buildTickets(x.map(ligne))[0]!;
  it("lignes sans heure : dans l'ordre de leur numéro", () => {
    const t = un(
      { lineRef: "2", product: "B" },
      { lineRef: "1", product: "A" },
      { lineRef: "3", soldTime: "12:00", product: "C" },
    );
    expect(t.lines.map((l) => l.product)).toEqual(["C", "A", "B"]);
  });
  it("couverts et quantités : la somme, ou rien si une donnée manque", () => {
    expect([un({}, {}).covers, un({ covers: undefined }).covers, un({ covers: 2 }, { covers: 3 }, {}).covers]).toEqual([
      null,
      null,
      5,
    ]);
    expect([un({ quantity: "1.5" }, { quantity: "2" }).items, un({ quantity: "1.5" }, {}).items]).toEqual([
      "3.500",
      null,
    ]);
  });
  it("format le plus récent, un seul serveur, montant à « -0.00 », première table écrite", () => {
    expect([un({ formatVersion: 1 }, {}).formatVersion, un({ formatVersion: undefined }).formatVersion]).toEqual([
      2, 1,
    ]);
    expect(un({ serverName: "Ana" }, { serverName: "ana " }).flags).toEqual([]);
    expect(un({ amountTtc: "-0.00" }, {}).flags).toEqual([]);
    expect([un({ tableLabel: " " }, { tableLabel: "T4" }).table, un({ tableLabel: "" }, {}).table]).toEqual([
      "T4",
      null,
    ]);
  });
  it("recherche : un filtre seul suffit, une seule ligne du ticket aussi", () => {
    const t = buildTickets([
      ligne({ ticketRef: "1", serverName: "Ana", channel: "salle", tableLabel: "T1", product: "Café" }),
      ligne({ ticketRef: "1", product: "Thé" }),
      ligne({ ticketRef: "2", serverName: "Bob", channel: "emporter", tableLabel: "T2", businessDate: "2026-11-03" }),
    ]);
    const refs = (q: Parameters<typeof queryTickets>[1]) => queryTickets(t, q).rows.map((x) => x.ticketRef);
    expect([refs({}), refs({ server: "ana" }), refs({ channel: "emporter" }), refs({ table: "T1" })]).toEqual([
      ["2", "1"],
      ["1"],
      ["2"],
      ["1"],
    ]);
    // Le lundi 2 novembre vaut 1.
    expect([refs({ weekday: 1 }), refs({ search: "the" }), refs({ search: "eau" })]).toEqual([["1"], ["1"], []]);
  });
  it("tri par remise : remises et offerts ajoutés ; pages bornées", () => {
    const t = buildTickets([
      ligne({ ticketRef: "1", discountTtc: "5.00" }),
      ligne({ ticketRef: "2", discountTtc: "3.00", compTtc: "4.00" }),
      ligne({ ticketRef: "3", discountTtc: "4.00", compTtc: "1.50" }),
    ]);
    expect(queryTickets(t, { sort: "discount" }).rows.map((x) => x.ticketRef)).toEqual(["2", "3", "1"]);
    const page = (o: object) => {
      const r = queryTickets(t, { pageSize: 2, ...o });
      return [r.page, r.pages, r.rows.length];
    };
    expect([page({}), page({ page: 2 }), page({ page: 9 }), page({ page: 0 })]).toEqual([
      [1, 2, 2],
      [2, 2, 1],
      [2, 2, 1],
      [1, 2, 2],
    ]);
    expect([queryTickets(t, { pageSize: 0 }).pageSize, queryTickets(t, { pageSize: 201 }).pageSize]).toEqual([1, 200]);
  });
});

describe("export des mercuriales", () => {
  const offre = (
    itemName: string,
    supplierName: string,
    o: Partial<ExportOfferRow["offer"]> = {},
    x: Partial<ExportOfferRow> = {},
  ) =>
    ({
      offer: {
        id: `${itemName}${supplierName}`,
        itemId: itemName,
        supplierId: supplierName,
        supplierRef: null,
        label: null,
        priceHt: "2.00",
        contentQuantity: "1",
        contentUnit: "kg",
        priceDate: "2026-11-02",
        hiddenAt: null,
        ...o,
      },
      supplierName,
      itemName,
      family: "Légumes",
      vatRate: "0.0550",
      base: { unit: "kg", label: "par kg" },
      normalized: new D("2"),
      ...x,
    }) as ExportOfferRow;
  const ctx = { today: "2026-12-28", establishment: "Brasserie Fictive" };
  const table = (l: ExportOfferRow[], o: object = {}) =>
    buildMercurialeExport(l, { scope: "tout", detail: "references", ...o }, ctx)!;
  it("une ligne : quatre décimales au plus, TVA en pourcentage, prix nul à confirmer", () => {
    const l = offre(
      "Citron",
      "Zed",
      { priceHt: "1.23456", contentQuantity: "0.33336" },
      { normalized: new D("1.123456") },
    );
    expect(table([l]).rows[0]).toEqual([
      "Zed",
      null,
      "Citron",
      "Citron",
      "Légumes",
      "1,2346",
      "0,3334",
      "kg",
      "5,5 %",
      "1,1235",
      "kg",
      "02/11/2026",
      "oui",
    ]);
    const r = table([offre("Citron", "Zed", { priceHt: "0" }, { vatRate: null, normalized: null })]).rows[0]!;
    expect([r[5], r[8], r[9]]).toEqual(["Donnée manquante", null, "Donnée manquante"]);
  });
  it("ordre : fournisseur, puis famille, puis produit", () => {
    const l = [
      offre("Bar", "Zed", {}, { family: "Poissons" }),
      offre("Tomate", "Zed"),
      offre("Ail", "Zed"),
      offre("Zeste", "Abc", {}, { family: " " }),
    ];
    expect(table(l).rows.map((r) => r[3])).toEqual(["Zeste", "Ail", "Tomate", "Bar"]);
    const zed = table(l, { scope: "fournisseur", supplierId: "Zed" });
    expect([zed.title, zed.head[0], zed.head.length, zed.widths.length, zed.rows[0]!.length]).toEqual([
      "Mercuriale Zed",
      "Référence",
      12,
      12,
      12,
    ]);
    expect(buildMercurialeExport(l, { scope: "fournisseur", supplierId: "x", detail: "references" }, ctx)).toBeNull();
    expect(table(l, { q: "tomate" }).rows.map((r) => r[3])).toEqual(["Tomate"]);
  });
  it("meilleur prix par produit : visible d'abord, puis le moins cher, un prix inconnu en dernier", () => {
    const l = [
      offre("Ail", "Masqué", { hiddenAt: new Date(0) }, { normalized: new D("1") }),
      offre("Ail", "Inconnu", {}, { normalized: null }),
      offre("Ail", "Cher", {}, { normalized: new D("3.123456") }),
      offre("Ail", "Bon", { contentQuantity: "0.33336" }, { normalized: new D("2.123456") }),
      offre("Bar", "Cher", {}, { family: "Aaa" }),
    ];
    for (const ordre of [l, [...l].reverse()]) {
      const r = table(ordre, { detail: "produits" }).rows;
      expect(r.map((x) => x[0])).toEqual(["Bar", "Ail"]);
      expect(r[1]).toEqual(["Ail", "Légumes", "2,1235", "kg", "Bon", null, "2", "0,3334", "kg", "02/11/2026", "4"]);
    }
  });
  it("demande lue dans l'adresse : valeurs connues seulement, textes bornés", () => {
    const lire = (s: string) => parseExportRequest(new URLSearchParams(s));
    expect(lire("")).toEqual({
      scope: "tout",
      detail: "references",
      format: "xlsx",
      supplierId: null,
      family: null,
      q: null,
    });
    expect(
      [
        "quoi=x",
        "detail=x",
        "format=x",
        "quoi=fournisseur",
        "quoi=fournisseur&fournisseur=12",
        "quoi=famille&famille=%20",
      ].map(lire),
    ).toEqual(Array(6).fill(null));
    const id = "0a1b2c3d-0000-4000-8000-00000000000f";
    expect(lire(`quoi=fournisseur&fournisseur=${id}`)?.supplierId).toBe(id);
    const long = lire(`quoi=famille&famille=${"a".repeat(130)}&q=${"b".repeat(130)}`)!;
    expect([long.family!.length, long.q!.length]).toEqual([120, 120]);
    expect(table([offre("Ail", "x".repeat(50))], { scope: "fournisseur", supplierId: "x".repeat(50) }).fileBase).toBe(
      `mercuriale-${"x".repeat(40)}-2026-12-28`,
    );
  });
});
