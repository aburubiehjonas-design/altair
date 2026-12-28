import { describe, expect, it } from "vitest";
import { Money, NO_PAYMENT_METHOD, computeSalesMetrics, type SaleLineInput } from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
let n = 0;
const line = (over: Partial<SaleLineInput>): SaleLineInput => ({
  id: `s${++n}`,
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
  ...over,
});
const run = (sales: SaleLineInput[]) =>
  computeSalesMetrics({ period: nov, sales, lastSyncAt: null, isDemo: false, now: "2026-11-29T00:00:00Z" });

describe("Indicateurs de ventes (FIN-SALES-001)", () => {
  const sales = [
    line({ ticketRef: "T1", amountHt: "20.00", vatAmount: "2.00", amountTtc: "22.00" }),
    line({ ticketRef: "T1", amountHt: "10.00", vatRate: "0.2000", vatAmount: "2.00", amountTtc: "12.00" }),
    line({ ticketRef: "T2", amountHt: "30.00", vatAmount: "3.00", amountTtc: "33.00", paymentMethod: " espèces" }),
    line({
      ticketRef: "T2",
      businessDate: "2026-11-03",
      amountHt: "9.09",
      vatAmount: "0.91",
      amountTtc: "10.00",
      paymentMethod: "Espèces",
    }),
    line({
      ticketRef: "T3",
      businessDate: "2026-11-03",
      amountHt: "5.00",
      vatAmount: "0.50",
      amountTtc: "5.50",
      paymentMethod: null,
    }),
    line({ ticketRef: "HORS", businessDate: "2026-12-01" }),
  ];
  const m = run(sales);

  it("TVA par taux : sommes des lignes, HT + TVA = TTC, avertissement « pas une déclaration »", () => {
    expect(m.vatByRate.map((r) => [r.label, r.ht.value, r.vat.value, r.ttc.value])).toEqual([
      ["20 %", "10.00", "2.00", "12.00"],
      ["10 %", "64.09", "6.41", "70.50"],
    ]);
    for (const r of m.vatByRate) expect(Money.of(r.ht.value!).add(Money.of(r.vat.value!)).toFixed()).toBe(r.ttc.value);
    expect(m.vatCollected.value).toBe("8.41");
    expect(m.vatCollected.warnings[0]).toMatch(/ne remplace pas la déclaration de TVA/);
  });

  it("un ticket à 2 lignes (2 taux) = 1 ticket ; même référence à deux dates = 2 tickets", () => {
    expect(m.tickets).toMatchObject({ value: "4", reliability: "medium", unit: "count" });
    expect(m.tickets.warnings[0]).toMatch(/numéro de ticket/);
  });

  it("ticket moyen arrondi au centime à la fin", () => {
    expect(m.averageTicketTtc.value).toBe("20.63"); // 82,50 ÷ 4 = 20,625
    expect(m.averageTicketHt.value).toBe("18.52"); // 74,09 ÷ 4 = 18,5225
  });

  it("modes de paiement : libellés normalisés, « Non renseigné » en dernier, parts = 100,00 exactement", () => {
    expect(m.paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value])).toEqual([
      ["espèces", "43.00", "52.12"],
      ["CB", "34.00", "41.21"],
      [NO_PAYMENT_METHOD, "5.50", "6.67"],
    ]);
    const total = Money.sum(m.paymentSplit.map((p) => Money.of(p.sharePct.value!)));
    expect(total.toFixed()).toBe("100.00");
    expect(m.paymentSplit[0]!.ttc.reliability).toBe("medium"); // 4 lignes sur 5 = 80 %
    expect(m.paymentCoverage.value).toBe("80.00");
  });

  it("aucun mode de paiement : répartition Donnée manquante", () => {
    const r = run([line({ paymentMethod: null }), line({ paymentMethod: "  " })]);
    expect(r.paymentSplit).toEqual([]);
    expect(r.paymentCoverage).toMatchObject({ value: null, status: "missing" });
    expect(r.paymentCoverage.warnings[0]).toMatch(/Donnée manquante/);
  });

  it("aucune vente : chaque Figure est manquante (null), jamais « 0 »", () => {
    const r = run([]);
    for (const f of [r.vatCollected, r.tickets, r.averageTicketTtc, r.averageTicketHt, r.paymentCoverage]) {
      expect(f).toMatchObject({ value: null, status: "missing", reliability: "none" });
    }
    expect(r.vatByRate).toEqual([]);
    expect(r.paymentSplit).toEqual([]);
  });

  it("données v1 : champs du format enrichi non calculés, motif « il faut la colonne »", () => {
    expect(m.unavailable.map((u) => u.key)).toEqual(["hour", "service", "channel", "server", "discounts", "comps"]);
    for (const u of m.unavailable) expect(u.reason).toMatch(/il faut la colonne/);
    for (const b of [m.byHour, m.byService, m.byChannel, m.byServer, m.topProducts, m.byFamily]) {
      expect(b.rows).toEqual([]);
      expect(b.coverage).toMatchObject({ value: null, status: "missing" });
    }
    for (const f of [m.discountsTtc, m.discountsHt, m.compsTtc, m.compsHt, m.discountRatePct])
      expect(f).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(m.paymentSingleMethodLimit).toBe(true);
  });

  it("remboursement négatif : parts non calculées plutôt qu'inventées", () => {
    const r = run([
      line({}),
      line({ paymentMethod: "Espèces", amountHt: "-10.00", vatAmount: "-1.00", amountTtc: "-11.00", ticketRef: "R" }),
    ]);
    expect(r.paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value, p.sharePct.status])).toEqual([
      ["CB", "11.00", null, "missing"],
      ["Espèces", "-11.00", null, "missing"],
    ]);
  });
});

describe("Indicateurs de ventes enrichis (FIN-SALES-002 à 005)", () => {
  const v2 = (over: Partial<SaleLineInput>): SaleLineInput => line({ formatVersion: 2, paymentMethod: null, ...over });
  const runWith = (sales: SaleLineInput[], extra: Partial<Parameters<typeof computeSalesMetrics>[0]> = {}) =>
    computeSalesMetrics({ period: nov, sales, lastSyncAt: null, isDemo: false, now: "2026-11-29T00:00:00Z", ...extra });

  it("non-régression : données v1, avec ou sans les nouveaux paramètres, mêmes Figures qu'avant", () => {
    const sales = [
      line({ ticketRef: "T1", amountHt: "20.00", vatAmount: "2.00", amountTtc: "22.00", category: "Cuisine" }),
      line({ ticketRef: "T2", amountHt: "30.00", vatAmount: "3.00", amountTtc: "33.00", paymentMethod: "Espèces" }),
    ];
    const a = runWith(sales);
    const b = runWith(sales, { payments: [], servicePeriods: new Map(), withServerDetail: true });
    for (const k of ["tickets", "averageTicketTtc", "averageTicketHt", "vatCollected", "paymentCoverage"] as const)
      expect(b[k]).toEqual(a[k]);
    expect(b.paymentSplit).toEqual(a.paymentSplit);
    expect(b.vatByRate).toEqual(a.vatByRate);
    expect(a.tickets).toMatchObject({
      value: "2",
      reliability: "medium",
      formula: "Nombre de couples (établissement, date, référence) distincts",
    });
    expect(a.paymentSplit[0]!.ttc.warnings).toContain(
      "Un ticket payé avec plusieurs moyens de paiement n'est pas représentable dans le format actuel (un mode par ligne).",
    );
  });

  it("catégorie : calculée aussi pour le v1, libellés repliés (accents, casse), « Non renseigné » en dernier", () => {
    const r = runWith([
      line({ category: "Cuisine", amountHt: "60.00" }),
      line({ category: " cuisine ", amountHt: "20.00" }),
      line({ category: "Boissons", amountHt: "10.00" }),
      line({ category: null, amountHt: "10.00" }),
    ]);
    expect(r.byCategory.rows.map((x) => [x.label, x.ht.value, x.sharePct.value])).toEqual([
      ["Cuisine", "80.00", "80.00"],
      ["Boissons", "10.00", "10.00"],
      ["Non renseigné", "10.00", "10.00"],
    ]);
    expect(r.byCategory.coverage).toMatchObject({ value: "90.00", reliability: "medium" });
  });

  it("famille : règle produit prioritaire sur la catégorie, « Non classé », manquante sans configuration", () => {
    const sales = [
      v2({ category: "Boissons", product: "Café gourmand", amountHt: "6.00" }),
      v2({ category: "Boissons", product: "Bière", amountHt: "4.00" }),
      v2({ category: "Divers", product: "Goodies", amountHt: "10.00" }),
    ];
    const families = {
      rules: [
        { kind: "category" as const, key: "boissons", familyName: "Boissons" },
        { kind: "product" as const, key: "cafe gourmand", familyName: "Desserts" },
      ],
    };
    const r = runWith(sales, { families });
    expect(r.byFamily.rows.map((x) => [x.label, x.ht.value])).toEqual([
      ["Desserts", "6.00"],
      ["Boissons", "4.00"],
      ["Non classé", "10.00"],
    ]);
    expect(r.byFamily.coverage.reliability).toBe("low");
    const none = runWith(sales, { families: { rules: [] } });
    expect(none.byFamily.rows).toEqual([]);
    expect(none.byFamily.coverage.warnings[0]).toMatch(/Réglages › Modules, « Familles et services »/);
    expect(none.unavailable.map((u) => u.key)).toContain("family");
    expect(none.unavailable.find((u) => u.key === "family")!.reason).toMatch(/Aucune famille de reporting configurée/);
    // Familles créées (« familles proposées ») mais aucune correspondance : le motif le dit.
    const noRules = runWith(sales, { families: { configured: true, rules: [] } });
    expect(noRules.unavailable.find((u) => u.key === "family")!.reason).toMatch(
      /aucune correspondance catégorie ou produit/,
    );
  });

  it("heure : tri à partir de 05 h (00 h après 23 h)", () => {
    const r = runWith([
      v2({ soldTime: "00:20:00" }),
      v2({ soldTime: "23:40:00" }),
      v2({ soldTime: "12:31:00" }),
      v2({ soldTime: "05:00:00" }),
    ]);
    expect(r.byHour.rows.map((x) => x.label)).toEqual(["05 h", "12 h", "23 h", "00 h"]);
    expect(r.unavailable.map((u) => u.key)).not.toContain("hour");
  });

  it("service : celui du fichier prioritaire, sinon déduit des horaires (plage qui passe minuit), sinon « Non renseigné »", () => {
    const servicePeriods = new Map([
      [
        "E1",
        [
          { name: "Midi", start: "11:00", end: "15:00" },
          { name: "Nuit", start: "22:00", end: "02:00" },
        ],
      ],
    ]);
    const r = runWith(
      [
        v2({ soldTime: "12:30:00", service: "Brunch", amountHt: "10.00" }),
        v2({ soldTime: "12:45:00", amountHt: "20.00" }),
        v2({ soldTime: "01:15:00", amountHt: "30.00" }),
        v2({ soldTime: "17:00:00", amountHt: "40.00" }),
      ],
      { servicePeriods },
    );
    expect(r.byService.rows.map((x) => [x.label, x.ht.value])).toEqual([
      ["Nuit", "30.00"],
      ["Midi", "20.00"],
      ["Brunch", "10.00"],
      ["Non renseigné", "40.00"],
    ]);
    expect(r.byService.coverage.formula).toMatch(/déduit de l'heure selon les horaires configurés/);
    expect(r.byService.coverage.warnings.join(" ")).toMatch(/2 lignes : service déduit/);
  });

  it("remises et offerts : TTC, HT au taux de la ligne, taux sur le CA avant remises", () => {
    const r = runWith([
      v2({
        amountTtc: "10.00",
        amountHt: "8.33",
        vatAmount: "1.67",
        vatRate: "0.2000",
        discountTtc: "2.00",
        compTtc: "0.00",
      }),
      v2({
        amountTtc: "0.00",
        amountHt: "0.00",
        vatAmount: "0.00",
        vatRate: "0.1000",
        discountTtc: "0.00",
        compTtc: "6.50",
      }),
    ]);
    expect(r.discountsTtc).toMatchObject({ value: "2.00", reliability: "high" });
    expect(r.discountsHt.value).toBe("1.67");
    expect(r.compsTtc.value).toBe("6.50");
    expect(r.compsHt.value).toBe("5.91");
    expect(r.discountRatePct.value).toBe("45.95"); // 8,50 ÷ (10,00 + 8,50) × 100
    expect(r.unavailable.map((u) => u.key)).not.toContain("discounts");
  });

  it("remises : couverture partielle (lignes v1) → fiabilité faible et total sous-estimé", () => {
    const r = runWith([v2({ discountTtc: "1.00", compTtc: "0.00" }), line({})]);
    expect(r.discountsTtc).toMatchObject({ value: "1.00", reliability: "low" });
    expect(r.discountsTtc.warnings.join(" ")).toMatch(
      /1 ligne sans la colonne « remise_ttc » dans le fichier importé.*sous-estimé/,
    );
    expect(r.discountRatePct.reliability).toBe("low");
  });

  it("tickets : tout v2 → fiabilité élevée sans avertissement ; mélange v1/v2 → moyenne avec le nombre de lignes v1", () => {
    const all = runWith([v2({ ticketRef: "A" }), v2({ ticketRef: "A" }), v2({ ticketRef: "B" })]);
    expect(all.tickets).toMatchObject({ value: "2", reliability: "high", warnings: [] });
    expect(all.tickets.formula).toMatch(/numéros de ticket réels \(format v2\)/);
    expect(all.averageTicketTtc.reliability).toBe("high");
    const mixed = runWith([v2({ ticketRef: "A" }), line({ ticketRef: "B" })]);
    expect(mixed.tickets.reliability).toBe("medium");
    expect(mixed.tickets.warnings[0]).toMatch(/^1 ligne au format v1 sur 2/);
  });

  it("modes de paiement : un ticket CB + espèces réparti par ses lignes de paiement, parts = 100,00", () => {
    const sales = [
      v2({ ticketRef: "A", amountTtc: "30.00", amountHt: "27.27", vatAmount: "2.73" }),
      v2({ ticketRef: "B", amountTtc: "10.00", amountHt: "9.09", vatAmount: "0.91", paymentMethod: "CB" }),
    ];
    const pay = (method: string, amountTtc: string) => ({
      establishmentId: "E1",
      businessDate: "2026-11-02",
      ticketRef: "A",
      method,
      amountTtc,
      status: "real_unvalidated" as const,
      batchId: "b1",
    });
    const r = runWith(sales, { payments: [pay("CB", "20.00"), pay("Espèces", "10.00")] });
    expect(r.paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value])).toEqual([
      ["CB", "30.00", "75.00"],
      ["Espèces", "10.00", "25.00"],
    ]);
    expect(r.paymentCoverage).toMatchObject({ value: "100.00", reliability: "high" });
    expect(r.paymentSingleMethodLimit).toBe(false);
    expect(r.paymentSplit[0]!.ttc.warnings).toEqual([]);
  });

  it("serveur : masqué sans le détail (team.view), visible avec", () => {
    const sales = [v2({ serverName: "Julie", amountHt: "10.00" }), v2({ serverName: "Marc", amountHt: "30.00" })];
    const hidden = runWith(sales);
    expect(hidden.serverHidden).toBe(true);
    expect(hidden.byServer.rows).toEqual([]);
    expect(hidden.byServer.coverage.warnings[0]).toMatch(/Non communiqué/);
    expect(hidden.unavailable.map((u) => u.key)).not.toContain("server");
    const shown = runWith(sales, { withServerDetail: true });
    expect(shown.byServer.rows.map((x) => [x.label, x.sharePct.value])).toEqual([
      ["Marc", "75.00"],
      ["Julie", "25.00"],
    ]);
  });

  it("produits : 20 premiers par CA HT avec quantité (3 décimales) ; canal", () => {
    const sales = Array.from({ length: 22 }, (_, i) =>
      v2({
        product: `P${String(i).padStart(2, "0")}`,
        amountHt: `${i + 1}.00`,
        quantity: "1.500",
        channel: i % 2 ? "emporter" : "sur_place",
      }),
    );
    const r = runWith(sales);
    expect(r.topProducts.rows).toHaveLength(20);
    expect(r.topProducts.rows[0]).toMatchObject({ label: "P21" });
    expect(r.topProducts.rows[0]!.quantity!.value).toBe("1.500");
    expect(r.byChannel.rows.map((x) => x.label)).toEqual(["À emporter", "Sur place"]);
  });

  it("aucune vente : toutes les nouvelles valeurs sont manquantes", () => {
    const r = runWith([], {
      payments: [],
      families: { rules: [{ kind: "category", key: "cuisine", familyName: "Cuisine" }] },
      withServerDetail: true,
    });
    for (const b of [r.byCategory, r.byFamily, r.byHour, r.byService, r.byChannel, r.byServer, r.topProducts]) {
      expect(b.rows).toEqual([]);
      expect(b.coverage).toMatchObject({ value: null, status: "missing" });
    }
    for (const f of [r.discountsTtc, r.discountsHt, r.compsTtc, r.compsHt, r.discountRatePct, r.tickets])
      expect(f.value).toBeNull();
  });
});
