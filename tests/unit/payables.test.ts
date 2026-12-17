import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { dueBucket, payableTotals, type Payable } from "@/lib/services/finance/payables";

const p = (v: Partial<Payable>): Payable => ({
  id: "x",
  establishmentId: "e",
  supplier: "S",
  number: null,
  date: null,
  dueDate: null,
  remainingTtc: Money.of("100"),
  bucket: "semaine",
  daysLate: 0,
  decision: "pay",
  decisionReason: null,
  decisionAuto: true,
  paymentDetail: null,
  onItsWay: false,
  ...v,
});

describe("Finance lot 2 : À payer", () => {
  it("tranches d'échéance : retard (jours), cette semaine (7 jours), plus tard, sans échéance", () => {
    expect(dueBucket("2026-12-10", "2026-12-14")).toEqual({ bucket: "retard", daysLate: 4 });
    expect(dueBucket("2026-12-14", "2026-12-14")).toEqual({ bucket: "semaine", daysLate: 0 });
    expect(dueBucket("2026-12-21", "2026-12-14")).toEqual({ bucket: "semaine", daysLate: 0 });
    expect(dueBucket("2026-12-22", "2026-12-14")).toEqual({ bucket: "plus_tard", daysLate: 0 });
    expect(dueBucket(null, "2026-12-14")).toEqual({ bucket: "sans_echeance", daysLate: 0 });
  });

  it("totaux : bloqué à part, paiement déjà lancé dans Pennylane non compté", () => {
    const t = payableTotals([
      p({ bucket: "retard", remainingTtc: Money.of("50") }),
      p({ bucket: "semaine", remainingTtc: Money.of("30") }),
      p({ bucket: "retard", decision: "hold", remainingTtc: Money.of("20") }),
      p({ bucket: "semaine", onItsWay: true, remainingTtc: Money.of("70") }),
    ]);
    expect([t.late.toFixed(), t.lateCount, t.week.toFixed(), t.held.toFixed(), t.heldCount, t.total.toFixed()]).toEqual(
      ["50.00", 1, "30.00", "20.00", 1, "80.00"],
    );
  });
});
