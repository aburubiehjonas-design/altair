/** Unités écrites dans les mercuriales et chiffres de vente, vérifiés endroit par endroit. Données fictives, attendus à la main. */
import { describe, expect, it } from "vitest";
import { computeSalesMetrics, type SaleLineInput } from "@/lib/finance";
import { ticketFiguresFromTotals } from "@/lib/finance/sales-metrics";
import { SALES_UNAVAILABLE } from "@/lib/finance/sales-metrics-commun";
import { newProductPrice, packInItemUnit, priceInItemUnit, readFileUnit } from "@/lib/purchasing/file-unit";

describe("unité d'un prix dans le fichier du fournisseur", () => {
  const lus: [string, ReturnType<typeof readFileUnit>][] = [
    ["Carton de 6 x 75 cl", { quantity: "1", unit: "carton", count: "6", each: { quantity: "75", unit: "cl" } }],
    ["carton 12 x 2 dl", { quantity: "1", unit: "carton", count: "12", each: { quantity: "20", unit: "cl" } }],
    ["6 x 1 L", { quantity: "1", unit: "colis", count: "6", each: { quantity: "1", unit: "L" } }],
    ["truc 6 x 1 L", { quantity: "1", unit: "colis", count: "6", each: { quantity: "1", unit: "L" } }],
    ["6 bouteilles 75 cl", { quantity: "1", unit: "pack", count: "6", each: { quantity: "75", unit: "cl" } }],
    ["sac 2 tonnes", { quantity: "1", unit: "sac", each: { quantity: "2000", unit: "kg" } }],
    ["truc 5 kg", { quantity: "1", unit: "colis", each: { quantity: "5", unit: "kg" } }],
    ["carton 2 douzaines", { quantity: "1", unit: "carton", count: "24" }],
    ["Boîte 1/5", { quantity: "1", unit: "boîte" }],
    ["1/2 kg", { quantity: "0.5", unit: "kg" }],
    ["1/4 L", { quantity: "0.25", unit: "L" }],
    ["3 douzaines", { quantity: "36", unit: "pièce" }],
    ["Prix au kg net", { quantity: "1", unit: "kg" }],
    ["truc 5", null],
    ["kg 5", null],
    ["carton 5 zzz", null],
    ["carton 0 x 1 L", null],
    ["", null],
  ];
  it.each(lus)("« %s »", (ecrit, attendu) => expect(readFileUnit(ecrit)).toEqual(attendu));

  const huile = { name: "Huile", unit: "L" },
    oeuf = { name: "Oeuf", unit: "pièce" };
  it("prix ramené à l'unité de la fiche ; le dernier prix connu départage", () => {
    expect(priceInItemUnit("12", "Carton 6x1L", huile, "2")).toEqual({ price: "2", doubt: false });
    expect(priceInItemUnit("12", "Carton 6x1L", huile, null)).toEqual({ price: "2", doubt: true });
    expect(priceInItemUnit("12", "Carton de 24", oeuf, "0.5")).toEqual({ price: "0.5", doubt: false });
    expect(priceInItemUnit("10", "3 L", huile, "3.3")).toEqual({ price: "3.333333", doubt: false });
    // Déjà proche tel quel : 12 € l'unité, le carton ne dit que le conditionnement.
    expect(priceInItemUnit("12", "Carton 6x1L", huile, "12")).toEqual({ price: "12", doubt: false });
    // Les deux sont proches : converti, à vérifier si le prix écrit collait mieux.
    expect(priceInItemUnit("1", "1.1 L", huile, "1")).toEqual({ price: "0.909091", doubt: true });
    expect(priceInItemUnit("1", "1.1 L", huile, "0.95")).toEqual({ price: "0.909091", doubt: false });
    expect(priceInItemUnit("5", "", huile, "1")).toEqual({ price: "5", doubt: false });
    // Écart de 30 % accepté, au-delà à vérifier.
    expect([priceInItemUnit("7.8", "2 L", huile, "3").doubt, priceInItemUnit("7.82", "2 L", huile, "3").doubt]).toEqual(
      [false, true],
    );
  });
  it("contenu du colis : le fichier d'abord, la fiche sinon, le dernier prix en cas de désaccord", () => {
    const p = (raw: string, packSize: string | null, old: string | null, price = "12") =>
      packInItemUnit(price, raw, { ...huile, packSize }, old);
    expect([p("L", "0", null), p("L", null, null)]).toEqual([null, null]);
    expect(p("L", "6", null)).toEqual({ size: "6", doubt: false });
    expect(p("Carton 6x1L", "6", null)).toEqual({ size: "6", doubt: false });
    expect([p("Carton 6x1L", null, "2"), p("Carton 6x1L", null, "9"), p("Carton 6x1L", null, null)]).toEqual([
      { size: "6", doubt: false },
      { size: "6", doubt: true },
      { size: "6", doubt: false },
    ]);
    expect([p("Carton 6x1L", "12", "2"), p("Carton 6x1L", "12", "1"), p("Carton 6x1L", "12", "9")]).toEqual([
      { size: "6", doubt: false },
      { size: "12", doubt: false },
      { size: "6", doubt: true },
    ]);
    expect(p("6 x 33.333 cl", null, null)?.size).toBe("2");
  });
  it("produit à créer : le prix écrit reste tel quel pour une unité, il est divisé pour plusieurs", () => {
    expect(newProductPrice("12.00", "10 x 1 kg", "kg")).toEqual({ unit: "kg", price: "1.2" });
    expect(newProductPrice("12.00", "1000 g", "kg")).toEqual({ unit: "kg", price: "12.00" });
    expect(newProductPrice("12.00", "2 kg", "kg")).toEqual({ unit: "kg", price: "6" });
  });
});

describe("chiffres de vente", () => {
  const nov = { from: "2026-11-01", to: "2026-11-30" };
  let n = 0;
  const ligne = (o: Partial<SaleLineInput> = {}): SaleLineInput => ({
    id: `v${++n}`,
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T1",
    amountHt: "10.00",
    vatRate: "0.1000",
    vatAmount: "1.00",
    amountTtc: "11.00",
    covers: null,
    paymentMethod: "CB",
    status: "real_unvalidated",
    batchId: "b1",
    formatVersion: 2,
    ...o,
  });
  const calc = (sales: SaleLineInput[], o: object = {}) =>
    computeSalesMetrics({ period: nov, sales, lastSyncAt: null, isDemo: false, ...o });
  it("premier et dernier jour compris, veille et lendemain exclus", () => {
    const jours = ["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"];
    const r = calc(jours.map((businessDate, i) => ligne({ businessDate, ticketRef: `T${i}` })));
    expect([r.tickets.value, r.averageTicketTtc.value, r.averageTicketHt.value]).toEqual(["2", "11.00", "10.00"]);
  });
  it("numéros de ticket : l'avertissement compte les lignes de l'ancien format", () => {
    const vieux = "Suppose que la colonne « reference »";
    const r = (...v: number[]) => calc(v.map((formatVersion) => ligne({ formatVersion }))).tickets;
    expect([r(2, 2).reliability, r(2, 2).warnings]).toEqual(["high", []]);
    expect(r(1, 1).warnings[0]).toMatch(new RegExp(`^${vieux}`));
    expect(r(1, 2, 2).warnings[0]).toMatch(/^1 ligne au format v1 sur 3 : pour elles, suppose que la colonne/);
    const totaux = (lines: number, v1Lines: number) =>
      ticketFiguresFromTotals({
        period: nov,
        totals: { tickets: 1, ttc: "11.00", ht: "10.00", lines, v1Lines, statuses: ["real_unvalidated"], batchIds: [] },
        lastSyncAt: null,
        isDemo: false,
      }).tickets;
    expect([totaux(3, 0).warnings, totaux(3, 3).warnings, totaux(3, 1).warnings]).toEqual([
      r(2, 2).warnings,
      r(1, 1).warnings,
      r(1, 2, 2).warnings,
    ]);
    expect(totaux(0, 0)).toMatchObject({ value: null, warnings: ["Aucune vente importée sur la période."] });
  });
  it("remises et offerts : le motif de chaque colonne absente, le taux sur les lignes complètes", () => {
    const motif = (key: string) => [SALES_UNAVAILABLE.find((u) => u.key === key)!.reason];
    const vide = calc([ligne()]);
    expect([vide.discountsTtc.warnings, vide.compsTtc.warnings]).toEqual([motif("discounts"), motif("comps")]);
    const r = calc([
      ligne({ amountTtc: "9.00", discountTtc: "1.00" }),
      ligne({ amountTtc: "8.00", discountTtc: "1.00", compTtc: "1.00" }),
    ]);
    // Une seule ligne porte les deux : (1 + 1) ÷ (8 + 2) = 20 %.
    expect([r.discountsTtc.value, r.compsTtc.value, r.discountRatePct.value, r.discountRatePct.reliability]).toEqual([
      "2.00",
      "1.00",
      "20.00",
      "low",
    ]);
    expect(r.discountRatePct.warnings[0]).toMatch(/^1 ligne sans remise ou offert renseigné : exclue du taux/);
  });
});
