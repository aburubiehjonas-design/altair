import { describe, expect, it } from "vitest";
import {
  ALLOWED_VAT_RATES,
  Money,
  allocate,
  computeOperatingResult,
  eachDay,
  fromHT,
  fromTTC,
  type ExpenseInput,
  type SaleInput,
} from "@/lib/finance";
import { parseCategoryLinks, pennylaneChargeLines, SPREAD_MONTHS } from "@/lib/pennylane/categories";

/**
 * FIN-020 : invariants transverses des calculs financiers, vérifiés sur des centaines de cas tirés au hasard (graine
 * fixe, donc reproductibles). Les montants sont fabriqués en centimes entiers puis écrits en chaîne : aucun flottant.
 */
function rng(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}
const cents = (c: number) =>
  `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const sum = (xs: readonly string[]) => Money.sum(xs.map((x) => Money.of(x)));

describe("Invariants financiers (FIN-020)", () => {
  it("répartition : la somme des parts est toujours égale au montant, au centime", () => {
    const r = rng(20261202);
    for (let i = 0; i < 500; i++) {
      const total = Money.of(cents(r(2_000_000) - 500_000));
      const weights: string[] = Array.from({ length: 1 + r(12) }, () => String(r(1000)));
      if (!weights.some((w) => Number(w) > 0)) weights[0] = "1";
      const parts = allocate(total, weights);
      expect(Money.sum(parts).toFixed()).toBe(total.toFixed());
      weights.forEach((w, k) => {
        if (w === "0") expect(parts[k]!.toFixed()).toBe("0.00");
      });
    }
  });

  it("TVA : HT + TVA = TTC dans les deux sens, à chaque taux français", () => {
    const r = rng(42);
    for (let i = 0; i < 400; i++) {
      const rate = ALLOWED_VAT_RATES[r(ALLOWED_VAT_RATES.length)]!;
      const amount = Money.of(cents(r(5_000_000)));
      for (const b of [fromHT(amount, rate), fromTTC(amount, rate)])
        expect(b.ht.add(b.vat).toFixed()).toBe(b.ttc.toFixed());
    }
  });

  it("résultat estimé : résultat = CA HT − charges, et le CA des jours additionne celui de la période", () => {
    const r = rng(7);
    const period = { from: "2026-11-01", to: "2026-11-30" };
    const days = eachDay(period);
    for (let i = 0; i < 40; i++) {
      const sales: SaleInput[] = Array.from({ length: 1 + r(60) }, (_, k) => {
        const ht = cents(1 + r(200_000));
        return {
          id: `s${k}`,
          businessDate: days[r(days.length)]!,
          amountHt: ht,
          amountTtc: ht,
          covers: null,
          status: "real_unvalidated",
          batchId: "b",
        };
      });
      const cats: ExpenseInput["category"][] = [
        "rent",
        "energy",
        "food",
        "beverage",
        "insurance",
        "payroll",
        "marketing",
      ];
      const expenses: ExpenseInput[] = Array.from({ length: r(8) }, (_, k) => {
        const from = days[r(days.length)]!;
        return {
          id: `e${k}`,
          category: cats[r(cats.length)]!,
          periodStart: from,
          periodEnd: days[days.indexOf(from) + r(days.length - days.indexOf(from))]!,
          amountHt: cents(1 + r(500_000)),
          status: "real_unvalidated",
        };
      });
      const run = (p: { from: string; to: string }) =>
        computeOperatingResult({
          period: p,
          now: "2026-12-01T08:00:00.000Z",
          isDemo: false,
          lastSyncAt: null,
          sales,
          expenses,
        });
      const total = run(period);
      expect(total.revenueHt.value).toBe(sum(sales.map((s) => s.amountHt)).toFixed());
      if (total.operatingResult.value !== null && total.chargesHt.value !== null) {
        expect(Money.of(total.revenueHt.value!).sub(Money.of(total.chargesHt.value)).toFixed()).toBe(
          total.operatingResult.value,
        );
      }
      const daily = days.map((d) => run({ from: d, to: d }).revenueHt.value).filter((v): v is string => v !== null);
      expect(sum(daily).toFixed()).toBe(total.revenueHt.value);
    }
  });

  it("étalement Pennylane : les parts mensuelles additionnent exactement le HT de la pièce, sans période qui se chevauche", () => {
    const r = rng(1312);
    for (let i = 0; i < 200; i++) {
      const months = SPREAD_MONTHS[r(SPREAD_MONTHS.length)]!;
      const ht = cents(1 + r(3_000_000));
      const date = `2026-${String(1 + r(12)).padStart(2, "0")}-${String(1 + r(28)).padStart(2, "0")}`;
      const out = pennylaneChargeLines({
        invoices: [
          {
            id: "x",
            establishmentId: "e1",
            date,
            number: "x",
            thirdParty: "Bailleur",
            raw: { currency_amount_before_tax: ht },
            categories: parseCategoryLinks([{ id: 1, label: "Loyers", weight: "1" }]),
          },
        ],
        mapping: new Map(),
        altairPurchases: [],
        spreads: new Map([["loyers", months]]),
      });
      expect(out.lines).toHaveLength(months);
      expect(sum(out.lines.map((l) => l.amountHt)).toFixed()).toBe(Money.of(ht).toFixed());
      for (let k = 1; k < out.lines.length; k++)
        expect(out.lines[k]!.periodStart > out.lines[k - 1]!.periodEnd).toBe(true);
    }
  });
});
