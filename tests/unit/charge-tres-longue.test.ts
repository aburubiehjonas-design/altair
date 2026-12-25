/**
 * Tour 38 (C13-108) : une charge de salaires peut être saisie « jusqu'en 2199 » faute de date de fin. Elle ne doit ni ralentir
 * les pages de résultat, ni changer les montants.
 */
import { describe, expect, it } from "vitest";
import { detectPayrollOverlap, type ExpenseForDedup } from "@/lib/finance";

const period = { from: "2026-11-01", to: "2026-11-30" };
const charge = (over: Partial<ExpenseForDedup>): ExpenseForDedup => ({
  id: "C1",
  establishmentId: "E1",
  category: "payroll",
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  amountHt: "3000.00",
  status: "real_unvalidated",
  supplier: null,
  decision: null,
  ...over,
});
const days = [{ establishmentId: "E1", date: "2026-11-11" }];

describe("charge de salaires sur plusieurs siècles", () => {
  it("cent charges de 1900 à 2199 se calculent sans attendre", () => {
    const long = Array.from({ length: 100 }, (_, i) =>
      charge({
        id: `C${i}`,
        periodStart: "1900-01-01",
        periodEnd: "2199-12-31",
        status: i % 2 ? "forecast" : "real_unvalidated",
      }),
    );
    const at = performance.now();
    const r = detectPayrollOverlap(long, days, period, () => true);
    expect(performance.now() - at).toBeLessThan(1_000);
    expect(r.overlaps).toHaveLength(100);
    // Une prévision ne compte pas là où une charge réelle couvre déjà tout.
    expect(r.kept).toHaveLength(50);
  });

  it("une prévision garde ses jours sans planning ni charge réelle, au prorata", () => {
    const r = detectPayrollOverlap(
      [
        charge({ status: "forecast" }),
        charge({ id: "C2", periodStart: "2026-11-20", periodEnd: "2199-12-31", amountHt: "10.00" }),
      ],
      [...days, { establishmentId: "E1", date: "2026-11-21" }],
      period,
      () => true,
    );
    // Restent du 1er au 8 (8 jours) et du 16 au 19 (4 jours) : la semaine du 9 est au planning, la charge réelle part du 20.
    expect(
      r.kept.filter((x) => x.id === "C1").map((x) => [x.periodStart, x.periodEnd, Number(x.amountHt).toFixed(2)]),
    ).toEqual([
      ["2026-11-01", "2026-11-08", "800.00"],
      ["2026-11-16", "2026-11-19", "400.00"],
    ]);
  });
});
