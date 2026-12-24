import { describe, expect, it } from "vitest";
import { D, Money, dishProfits, type Figure, type ProfitLine } from "@/lib/finance";

const f = (value: string | null) => ({ value }) as Figure;
const line = (o: Partial<Record<keyof ProfitLine, string | null>>): ProfitLine => ({
  revenueHt: f(o.revenueHt ?? null),
  costOfGoods: f(o.costOfGoods ?? null),
  payroll: f(o.payroll ?? null),
  otherCharges: f(o.otherCharges ?? null),
  profitBeforeTax: f(o.profitBeforeTax ?? null),
  tax: f(o.tax ?? null),
  profitAfterTax: f(o.profitAfterTax ?? null),
  netMargin: f(null),
});

describe("bénéfice par plat vendu (FIN-PROFIT-005)", () => {
  // Journée : CA 1 000, marchandises 300, salaires 350, autres 150 → avant impôt 200, impôt 30 (15 %).
  const day = line({
    revenueHt: "1000",
    costOfGoods: "300",
    payroll: "350",
    otherCharges: "150",
    profitBeforeTax: "200",
    tax: "30",
    profitAfterTax: "170",
  });

  it("entrecôte-frites : coût de la fiche, part des charges au prorata du CA, impôt au taux effectif", () => {
    const r = dishProfits(
      [
        {
          key: "entrecote",
          label: "Entrecôte frites sauce poivre",
          group: "Plats",
          quantity: new D(20),
          revenueHt: Money.of("500"),
          unitCost: Money.of("7.35"),
        },
        {
          key: "salade",
          label: "Salade",
          group: "Entrées",
          quantity: new D(10),
          revenueHt: Money.of("100"),
          unitCost: Money.of("6"),
        },
      ],
      day,
    );
    expect(r.overheadRatePct).toBe("50.00");
    expect(r.taxRatePct).toBe("15.00");
    const e = r.rows.find((x) => x.key === "entrecote")!;
    // 500 − 147 = 353 ; charges 250 ; avant impôt 103 ; impôt 15,45 ; après 87,55 ; par plat 4,38
    expect(e).toMatchObject({
      materialCost: "147.00",
      margin: "353.00",
      overhead: "250.00",
      profitBeforeTax: "103.00",
      tax: "15.45",
      profitAfterTax: "87.55",
      unitPrice: "25.00",
      unitProfitAfterTax: "4.38",
    });
    // Salade à perte : pas d'impôt sur une perte.
    expect(r.rows.find((x) => x.key === "salade")).toMatchObject({
      profitBeforeTax: "-10.00",
      tax: "0.00",
      profitAfterTax: "-10.00",
    });
    expect(r.rows[0]!.key).toBe("entrecote");
    expect(r.materialGap).toEqual({ theoretical: "207.00", actual: "300.00", diff: "93.00" });
    expect(r.revenueCoveragePct).toBe("60.0");
    expect(r.uncosted).toBeNull();
  });

  it("plat sans coût connu : son CA est dans le total mais pas dans la marge, et c'est dit (C19-072)", () => {
    const dish = (key: string, ht: string, cost: string | null) => ({
      key,
      label: key,
      group: "Plats",
      quantity: new D(10),
      revenueHt: Money.of(ht),
      unitCost: cost === null ? null : Money.of(cost),
    });
    const r = dishProfits([dish("entrecote", "500", "10"), dish("tartare", "120.40", null)], day);
    expect(r.totals).toMatchObject({ revenueHt: "620.40", materialCost: "100.00", margin: "400.00" });
    expect(r.uncosted).toEqual({ count: 1, revenueHt: "120.40" });
  });

  it("coût de fiche incomplet ou charges inconnues : Donnée manquante, jamais 0", () => {
    const r = dishProfits(
      [
        {
          key: "x",
          label: "Plat sans prix",
          group: "Plats",
          quantity: new D(2),
          revenueHt: Money.of("40"),
          unitCost: null,
        },
      ],
      line({ revenueHt: "40" }),
    );
    expect(r.rows[0]).toMatchObject({ materialCost: null, margin: null, overhead: null, profitAfterTax: null });
    expect(r.overheadRatePct).toBeNull();
    expect(r.materialGap).toBeNull();
    expect(r.totals.profitAfterTax).toBeNull();
  });

  it("taux d'impôt inconnu ou bénéfice nul : impôt « Donnée manquante » par plat, jamais 0 % (NEW-005)", () => {
    const dish = [
      {
        key: "e",
        label: "Entrecôte",
        group: "Plats",
        quantity: new D(2),
        revenueHt: Money.of("50"),
        unitCost: Money.of("7"),
      },
    ];
    const noTax = dishProfits(
      dish,
      line({
        revenueHt: "1000",
        costOfGoods: "300",
        payroll: "350",
        otherCharges: "150",
        profitBeforeTax: "200",
        tax: null,
        profitAfterTax: null,
      }),
    );
    expect(noTax.taxRatePct).toBeNull();
    expect(noTax.rows[0]).toMatchObject({ profitBeforeTax: "11.00", tax: null, profitAfterTax: null });
    const zero = dishProfits(
      dish,
      line({
        revenueHt: "1000",
        costOfGoods: "300",
        payroll: "400",
        otherCharges: "300",
        profitBeforeTax: "0",
        tax: "0",
        profitAfterTax: "0",
      }),
    );
    expect(zero.taxRatePct).toBeNull();
  });
});
