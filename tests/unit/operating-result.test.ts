import { describe, expect, it } from "vitest";
import {
  computeOperatingResult,
  moneyCards,
  prorataFactor,
  daysInPeriod,
  overlapDays,
  type ExpenseInput,
  type SaleInput,
} from "@/lib/finance";

const period = { from: "2026-11-01", to: "2026-11-30" };
const now = "2026-11-27T12:00:00.000Z";

function sale(date: string, ht: string, ttc: string, covers: number | null = 2): SaleInput {
  return {
    id: `s-${date}-${ht}`,
    businessDate: date,
    amountHt: ht,
    amountTtc: ttc,
    covers,
    status: "real_unvalidated",
    batchId: "b1",
  };
}
function exp(category: ExpenseInput["category"], from: string, to: string, ht: string): ExpenseInput {
  return {
    id: `e-${category}-${from}`,
    category,
    periodStart: from,
    periodEnd: to,
    amountHt: ht,
    status: "real_unvalidated",
  };
}

describe("Périodes", () => {
  it("compte les jours inclusifs et les années bissextiles", () => {
    expect(daysInPeriod({ from: "2028-02-01", to: "2028-02-29" })).toBe(29);
    expect(overlapDays({ from: "2026-10-15", to: "2026-11-14" }, period)).toBe(14);
    expect(
      prorataFactor({ from: "2026-10-01", to: "2026-12-31" }, period).times(92).toDecimalPlaces(20).toString(),
    ).toBe("30");
    expect(prorataFactor({ from: "2026-12-01", to: "2026-12-31" }, period).isZero()).toBe(true);
  });
  it("refuse les dates inexistantes", () => {
    expect(() => daysInPeriod({ from: "2026-02-30", to: "2026-03-01" })).toThrow(/inexistante/);
    expect(() => daysInPeriod({ from: "2026-03-02", to: "2026-03-01" })).toThrow();
  });
});

describe("Résultat opérationnel estimé", () => {
  it("calcule un résultat reproductible et traçable", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "1000.00", "1100.00", 40), sale("2026-11-03", "500.00", "550.00", 20)],
      expenses: [
        exp("food", "2026-11-01", "2026-11-30", "450.00"),
        exp("beverage", "2026-11-01", "2026-11-30", "60.00"),
        exp("payroll", "2026-11-01", "2026-11-30", "500.00"),
        exp("rent", "2026-11-01", "2026-11-30", "300.00"),
        exp("energy", "2026-10-01", "2026-12-31", "920.00"), // 30/92 → 300,00
      ],
    });
    expect(r.revenueHt.value).toBe("1500.00");
    expect(r.chargesHt.value).toBe("1610.00");
    expect(r.operatingResult.value).toBe("-110.00");
    expect(r.operatingResult.status).toBe("estimated");
    expect(r.operatingResult.formula).toContain("CA HT");
    expect(r.foodCostRatio.value).toBe("30.00");
    expect(r.primeCostRatio.value).toBe("67.33");
    expect(r.averageTicketTtc.value).toBe("27.50");
    expect(r.missingCategories).toEqual([]);
    expect(r.operatingResult.evidence).toContain("import:b1");
    // reproductibilité stricte
    const again = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "1000.00", "1100.00", 40), sale("2026-11-03", "500.00", "550.00", 20)],
      expenses: [
        exp("food", "2026-11-01", "2026-11-30", "450.00"),
        exp("beverage", "2026-11-01", "2026-11-30", "60.00"),
        exp("payroll", "2026-11-01", "2026-11-30", "500.00"),
        exp("rent", "2026-11-01", "2026-11-30", "300.00"),
        exp("energy", "2026-10-01", "2026-12-31", "920.00"),
      ],
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(r));
  });

  it("ne présente jamais un résultat sans ventes comme réel", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [],
      expenses: [exp("rent", "2026-11-01", "2026-11-30", "300")],
    });
    expect(r.operatingResult.value).toBeNull();
    expect(r.operatingResult.status).toBe("missing");
    expect(r.revenueHt.status).toBe("missing");
    expect(r.operatingResult.reliability).toBe("none");
  });

  it("un transfert de stock entre restaurants n'est pas une charge connue (CA19-248)", () => {
    const transfert = (amountHt: string) => ({
      ...exp("food", "2026-11-05", "2026-11-05", amountHt),
      source: "stock_transfer" as const,
    });
    const lire = (expenses: Parameters<typeof computeOperatingResult>[0]["expenses"]) => {
      const r = computeOperatingResult({
        period,
        now,
        isDemo: false,
        lastSyncAt: null,
        sales: [sale("2026-11-02", "1000", "1100")],
        expenses,
      });
      return [r.chargesHt.value, r.costOfGoods.value, r.grossMargin.value, r.operatingResult.value];
    };
    // Les deux restaurants affichés : le transfert s'annule, rien n'est connu.
    expect(lire([transfert("-80"), transfert("80")])).toEqual([null, null, null, null]);
    // Le seul restaurant qui reçoit : la marchandise reçue est connue, le résultat ne l'est pas.
    expect(lire([transfert("80")])).toEqual(["80.00", "80.00", "920.00", null]);
    // Une vraie charge à côté : le résultat revient, le transfert compte.
    expect(lire([transfert("80"), exp("rent", "2026-11-01", "2026-11-30", "300")])).toEqual([
      "380.00",
      "80.00",
      "920.00",
      "620.00",
    ]);
  });

  it("signale les catégories essentielles manquantes et dégrade la fiabilité", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "100", "110")],
      expenses: [],
    });
    expect(r.missingCategories).toEqual(["food", "beverage", "payroll", "rent", "energy"]);
    // Aucune charge du tout : les ventes seules ne sont pas un résultat (C19-352).
    expect(r.operatingResult).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(r.operatingMargin.value).toBeNull();
    expect(r.operatingResult.warnings[0]).toContain("Aucune charge connue");
    expect(r.foodCostRatio.value).toBeNull();
    expect(r.foodCostRatio.status).toBe("missing");
    // Sans aucun résultat estimé, rien ne peut être dit « surestimé » (C19-360).
    expect(r.operatingResult.warnings.join(" ")).not.toMatch(/surestimé/);
  });

  it("ignore les ventes et charges hors période", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-10-31", "999", "1098.90"), sale("2026-11-30", "100", "110")],
      expenses: [exp("rent", "2026-12-01", "2026-12-31", "300")],
    });
    expect(r.revenueHt.value).toBe("100.00");
    expect(r.chargesHt.value).toBeNull();
  });

  it("panier moyen : seuls les tickets avec couverts comptent, et les autres sont dits (C19-307)", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales: [sale("2026-11-02", "100", "110", 4), sale("2026-11-02", "50", "55", null)],
      expenses: [],
    });
    expect(r.averageTicketTtc.value).toBe("27.50"); // 110 ÷ 4 ; 165 ÷ 4 = 41,25 gonflerait la moyenne
    expect(r.averageTicketTtc.warnings[0]).toMatch(/55,00\s€ TTC de tickets sans couverts/);
    expect(r.covers.warnings[0]).toMatch(/sans nombre de couverts/);
  });

  it("propage le statut le moins fiable", () => {
    const r = computeOperatingResult({
      period,
      now,
      isDemo: true,
      lastSyncAt: null,
      sales: [{ ...sale("2026-11-02", "100", "110"), status: "provisional" }, sale("2026-11-03", "1", "1.10")],
      expenses: [],
    });
    expect(r.revenueHt.status).toBe("provisional");
    expect(r.revenueHt.isDemo).toBe(true);
  });
});

describe("FIN-016 : charges prévisionnelles distinguées du réalisé", () => {
  it("le résultat devient « prévisionnel » et chiffre la part prévue", () => {
    const sales = [sale("2026-11-02", "10000.00", "11000.00")];
    const real = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales,
      expenses: [exp("rent", "2026-11-01", "2026-11-30", "3000.00")],
    });
    expect(real.operatingResult).toMatchObject({ value: "7000.00", status: "estimated" });
    const mixed = computeOperatingResult({
      period,
      now,
      isDemo: false,
      lastSyncAt: null,
      sales,
      expenses: [
        exp("rent", "2026-11-01", "2026-11-30", "3000.00"),
        { ...exp("energy", "2026-11-01", "2026-11-30", "600.00"), status: "forecast" },
      ],
    });
    expect(mixed.operatingResult).toMatchObject({ value: "6400.00", status: "forecast" });
    expect(mixed.operatingResult.warnings.join(" ")).toMatch(/Dont 600,00 € HT de charges prévisionnelles/);
    expect(mixed.operatingMargin.status).toBe("forecast");
  });
});

describe("Coût des marchandises et marge brute sans inventaire (FIN-PURCH-001, FIN-MARGIN-001)", () => {
  const base = { period, now, isDemo: false, lastSyncAt: null, sales: [sale("2026-11-02", "1000.00", "1100.00", 40)] };
  it("sans détail de méthode : champs existants inchangés, coût des marchandises = food + beverage", () => {
    const r = computeOperatingResult({
      ...base,
      expenses: [
        exp("food", "2026-11-01", "2026-11-30", "300.00"),
        exp("beverage", "2026-11-01", "2026-11-30", "100.00"),
        exp("rent", "2026-11-01", "2026-11-30", "200.00"),
      ],
    });
    expect(r.chargesHt.value).toBe("600.00");
    expect(r.foodCostRatio.formula).toBe(
      "Coût nourriture = charges HT proratisées « achats alimentaires » ÷ CA HT × 100",
    );
    expect(r.costOfGoods).toMatchObject({ value: "400.00", status: "estimated", unit: "EUR" });
    expect(r.grossMargin).toMatchObject({ value: "600.00", status: "estimated" });
    expect(r.grossMarginRate).toMatchObject({ value: "60.00", unit: "percent" });
    expect(r.cogsMethod.method).toBe("purchases");
    expect(r.excludedExpenses).toEqual([]);
  });
  it("une seule catégorie : marge calculée, fiabilité faible, avertissement « boissons manquantes »", () => {
    const r = computeOperatingResult({ ...base, expenses: [exp("food", "2026-11-01", "2026-11-30", "300.00")] });
    expect(r.grossMargin).toMatchObject({ value: "700.00", reliability: "low" });
    expect(r.grossMargin.warnings[0]).toMatch(/Boissons manquantes : marge surestimée/);
  });
  it("aucune des deux : Donnée manquante", () => {
    const r = computeOperatingResult({ ...base, expenses: [exp("rent", "2026-11-01", "2026-11-30", "300.00")] });
    expect(r.grossMargin).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(r.costOfGoods.value).toBeNull();
  });
});

describe("Part des ventes quand les remboursements dépassent les ventes (audit 360°, chantier 08, tour 36)", () => {
  const result = (ht: string) =>
    computeOperatingResult({
      sales: [sale("2026-11-02", ht, ht)],
      expenses: [exp("food", "2026-11-01", "2026-11-30", "300"), exp("payroll", "2026-11-01", "2026-11-30", "500")],
      period,
      now,
      lastSyncAt: null,
      isDemo: true,
    });
  it("aucun pourcentage : une perte se lisait « 900 % des ventes » et une masse salariale négative paraissait en baisse", () => {
    for (const ht of ["-100", "0"]) {
      const r = result(ht);
      for (const f of [r.foodCostRatio, r.laborCostRatio, r.primeCostRatio, r.grossMarginRate])
        expect([f.value, f.status, f.reliability], `${ht} ${f.key}`).toEqual([null, "missing", "none"]);
      expect(r.laborCostRatio.warnings[0]).toMatch(/ne se calcule pas/);
      expect(
        moneyCards(r, { amountHt: null, count: 0, unvalued: 0, lastAt: null }).find((c) => c.key === "profit")!.share!
          .value,
      ).toBeNull();
    }
    expect(result("-100").operatingResult.value).toBe("-900.00");
    expect(result("1000").laborCostRatio.value).toBe("50.00");
  });
});
