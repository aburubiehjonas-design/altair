import { describe, expect, it } from "vitest";
import {
  computeOperatingResult,
  dedupPurchaseWindow,
  detectDoubleCounting,
  normalizeSupplier,
  type CogsPurchaseInput,
  type ExpenseForDedup,
} from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
const charge = (over: Partial<ExpenseForDedup> = {}): ExpenseForDedup => ({
  id: "C1",
  establishmentId: "E1",
  category: "food",
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  amountHt: "300.00",
  status: "real_unvalidated",
  supplier: "Métro Cash",
  decision: null,
  ...over,
});
const invoice = (over: Partial<CogsPurchaseInput> = {}): CogsPurchaseInput => ({
  invoiceId: "F1",
  establishmentId: "E1",
  category: "food",
  date: "2026-11-10",
  amountHt: "300.00",
  supplier: "METRO  cash ",
  status: "real_unvalidated",
  ...over,
});

describe("Double comptage charge / facture d'achat (FIN-RESULT-002)", () => {
  it("certain : même HT et même fournisseur (casse, accents et espaces ignorés) ; la charge est exclue, pas supprimée", () => {
    expect(normalizeSupplier(" Métro  Cash ")).toBe("metro cash");
    const r = detectDoubleCounting([charge()], [invoice()], nov);
    expect(r.kept).toEqual([]);
    expect(r.flags).toEqual([
      expect.objectContaining({
        expenseId: "C1",
        confidence: "certain",
        invoiceIds: ["F1"],
        excluded: true,
        amountHt: "300.0000",
      }),
    ]);
    expect(r.flags[0]!.reason).toMatch(/reste enregistrée/);
  });

  it("une facture en deux parts (produit reclassé, livraison à part) se compare entière à la charge (C19-390)", () => {
    const parts = [invoice({ amountHt: "200.00", stockCategory: "beverage" }), invoice({ amountHt: "100.00" })];
    const f = detectDoubleCounting([charge()], parts, nov).flags[0]!;
    expect([f.confidence, f.invoiceIds]).toEqual(["certain", ["F1"]]);
  });

  it("probable : montant ou fournisseur différent", () => {
    expect(detectDoubleCounting([charge()], [invoice({ amountHt: "120.00" })], nov).flags[0]!.confidence).toBe(
      "probable",
    );
    expect(detectDoubleCounting([charge({ supplier: null })], [invoice()], nov).flags[0]!.confidence).toBe("probable");
  });

  it("sans facture de la même catégorie et du même établissement : charge conservée sans signalement", () => {
    const r = detectDoubleCounting(
      [charge()],
      [
        invoice({ category: "beverage" }),
        invoice({ establishmentId: "E2" }),
        invoice({ amountHt: "-50.00", invoiceId: "AV" }),
      ],
      nov,
    );
    expect(r.kept.map((e) => e.id)).toEqual(["C1"]);
    expect(r.flags).toEqual([]);
    expect(r.kept[0]).not.toHaveProperty("supplier");
  });

  it("décision « keep » : conservée, signalement visible et non exclu ; « exclude » : exclusion confirmée", () => {
    const keep = detectDoubleCounting([charge({ decision: "keep" })], [invoice()], nov);
    expect(keep.kept.map((e) => e.id)).toEqual(["C1"]);
    expect(keep.flags[0]).toMatchObject({
      excluded: false,
      decision: "keep",
      reason: expect.stringMatching(/Conservée/),
    });
    const ex = detectDoubleCounting([charge({ decision: "exclude" })], [invoice()], nov);
    expect(ex.kept).toEqual([]);
    expect(ex.flags[0]).toMatchObject({
      excluded: true,
      decision: "exclude",
      reason: expect.stringMatching(/décision confirmée/),
    });
  });

  it("catégorie hors achats (loyer) et charge issue d'une facture : jamais signalées", () => {
    const r = detectDoubleCounting(
      [charge({ category: "rent" }), charge({ id: "P", source: "purchase" })],
      [invoice(), invoice({ category: "rent" })],
      nov,
    );
    expect(r.kept.map((e) => e.id)).toEqual(["C1", "P"]);
    expect(r.flags).toEqual([]);
  });

  it("facture hors de la période de la charge : ignorée ; dans la période de la charge mais hors fenêtre : signalée", () => {
    expect(
      detectDoubleCounting(
        [charge({ periodStart: "2026-11-01", periodEnd: "2026-11-05" })],
        [invoice({ date: "2026-11-10" })],
        nov,
      ).flags,
    ).toEqual([]);
    const r = detectDoubleCounting(
      [charge({ periodStart: "2026-10-01", periodEnd: "2026-11-30", amountHt: "610.00" })],
      [invoice({ date: "2026-10-15" })],
      nov,
    );
    expect(r.kept).toEqual([]);
    expect(r.flags[0]).toMatchObject({ excluded: true, amountHt: "300.0000" });
  });

  it("le signalement ne dépend pas de la fenêtre affichée : les deux moitiés du mois s'additionnent au mois", () => {
    const jan = { from: "2026-01-01", to: "2026-01-31" },
      h1 = { from: "2026-01-01", to: "2026-01-15" },
      h2 = { from: "2026-01-16", to: "2026-01-31" };
    const c = charge({ periodStart: "2026-01-01", periodEnd: "2026-01-31", amountHt: "310.00" });
    const inv = [invoice({ date: "2026-01-05", amountHt: "310.00" })];
    const runs = [jan, h1, h2].map((w) => detectDoubleCounting([c], inv, w));
    for (const r of runs) {
      expect(r.kept).toEqual([]);
      expect(r.flags).toHaveLength(1);
    }
    expect(runs.map((r) => r.flags[0]!.amountHt)).toEqual(["310.0000", "150.0000", "160.0000"]);
    expect(
      dedupPurchaseWindow(
        [c, charge({ id: "R", category: "rent", periodStart: "2025-01-01", periodEnd: "2027-01-01" })],
        h2,
      ),
    ).toEqual(jan);
  });

  it("montant exclu = part de la charge proratisée à la fenêtre ; avertissement dans le résultat", () => {
    // Charge de 610 € du 01/10 au 30/11 (61 j), dont 30 j en novembre → 300 €.
    const r = detectDoubleCounting(
      [
        charge({ periodStart: "2026-10-01", periodEnd: "2026-11-30", amountHt: "610.00" }),
        charge({ id: "R", category: "rent", amountHt: "1000.00" }),
      ],
      [invoice()],
      nov,
    );
    expect(r.flags[0]!.amountHt).toBe("300.0000");
    const res = computeOperatingResult({
      period: nov,
      now: "2026-11-29T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [
        {
          id: "s",
          businessDate: "2026-11-02",
          amountHt: "5000.00",
          amountTtc: "5500.00",
          covers: null,
          status: "real_unvalidated",
          batchId: "b",
        },
      ],
      expenses: [
        ...r.kept,
        {
          id: "F1",
          source: "purchase",
          category: "food",
          periodStart: "2026-11-10",
          periodEnd: "2026-11-10",
          amountHt: "300.00",
          status: "real_unvalidated",
        },
      ],
      doubleCount: r.flags,
    });
    expect(res.chargesHt.value).toBe("1300.00");
    expect(res.excludedExpenses).toEqual([
      expect.objectContaining({ id: "C1", amountHt: "300.00", confidence: "probable", invoiceIds: ["F1"] }),
    ]);
    expect(res.operatingResult.warnings.join(" ")).toMatch(/1 charge exclue pour double comptage probable.*300,00\s€/);
    expect(res.chargesHt.warnings.join(" ")).toMatch(/exclue/);
  });

  it("charge récurrente : un seul signalement par charge, montants des échéances cumulés", () => {
    const occ = [
      charge({ periodStart: "2026-10-16", periodEnd: "2026-11-15", amountHt: "310.00" }),
      charge({ periodStart: "2026-11-16", periodEnd: "2026-12-15", amountHt: "300.00" }),
    ];
    const r = detectDoubleCounting(occ, [invoice({ date: "2026-11-20" })], nov);
    // Première échéance : pas de facture du 01/11 au 15/11 → conservée ; seconde : facture du 20/11 → exclue (15 j sur 30 = 150 €).
    expect(r.kept.map((e) => e.periodStart)).toEqual(["2026-10-16"]);
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]!.amountHt).toBe("150.0000");
  });
});

describe("FIN-PAYROLL-003 : catégories concernées", () => {
  it("food, beverage et payroll peuvent recevoir une décision ; payroll n'est jamais rapprochée des factures d'achat", async () => {
    const { isDedupCategory, isPurchaseLikeCategory, detectDoubleCounting } = await import("@/lib/finance");
    expect(["food", "beverage", "payroll"].every(isDedupCategory)).toBe(true);
    expect(isDedupCategory("rent")).toBe(false);
    expect(isPurchaseLikeCategory("payroll")).toBe(false);
    const r = detectDoubleCounting(
      [
        {
          id: "p1",
          establishmentId: "e1",
          category: "payroll",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          amountHt: "250.00",
          status: "real_unvalidated",
          supplier: "Intérim",
          decision: null,
          label: "Paie",
        },
      ],
      [
        {
          invoiceId: "i1",
          establishmentId: "e1",
          category: "payroll",
          date: "2026-11-10",
          amountHt: "250.00",
          supplier: "Intérim",
          status: "real_unvalidated",
        },
      ],
      { from: "2026-11-01", to: "2026-11-30" },
    );
    expect(r.flags).toEqual([]);
    expect(r.kept).toEqual([
      {
        id: "p1",
        establishmentId: "e1",
        category: "payroll",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        amountHt: "250.00",
        status: "real_unvalidated",
      },
    ]);
  });
});

describe("beaucoup de charges et de factures (C13-208)", () => {
  it("une charge ne relit que les factures de sa catégorie et de son restaurant", () => {
    let reads = 0;
    const counted = (over: Partial<CogsPurchaseInput>) => {
      const row = invoice(over);
      return Object.defineProperty(row, "date", { get: () => (reads++, "2026-11-10"), enumerable: true });
    };
    const purchases = Array.from({ length: 2_000 }, (_, i) =>
      counted({ invoiceId: `F${i}`, establishmentId: `E${i % 200}` }),
    );
    const charges = Array.from({ length: 200 }, (_, i) => charge({ id: `C${i}`, establishmentId: `E${i}` }));
    const r = detectDoubleCounting(charges, purchases, nov);
    expect(r.flags).toHaveLength(200);
    expect(r.flags.every((f) => f.invoiceIds.length === 10)).toBe(true);
    // Deux lectures de date par facture au plus (début et fin de période), au lieu de 2 000 par charge.
    expect(reads).toBeLessThanOrEqual(4_000);
  });
});
