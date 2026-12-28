import { describe, expect, it } from "vitest";
import {
  NO_FAMILY,
  byFamily,
  changePct,
  withPrevious,
  bySupplier,
  dashboardPeriods,
  periodCovered,
  previousWeekLabel,
  sharePct,
  topProducts,
  totalIn,
  type ReceivedFee,
  type ReceivedLine,
} from "@/lib/purchasing/dashboard";
import { Money } from "@/lib/finance";

const L = (
  date: string,
  sup: string,
  item: string,
  family: string | null,
  lineHt: string,
  quantity = "1",
): ReceivedLine => ({
  date,
  supplierId: sup,
  supplierName: sup.toUpperCase(),
  itemId: item,
  itemName: item,
  family,
  unit: "kg",
  quantity,
  lineHt,
});

describe("Périodes du tableau de bord des achats", () => {
  it("semaine du lundi à aujourd'hui, mêmes jours la semaine d'avant, mois en cours et même mois N-1", () => {
    const p = dashboardPeriods("2026-12-13"); // dimanche
    expect(p.week).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(p.previousWeek).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(p.month).toEqual({ from: "2026-12-01", to: "2026-12-13" });
    expect(p.monthLastYear).toEqual({ from: "2025-12-01", to: "2025-12-13" });
    expect(p.months).toHaveLength(12);
    expect(p.months[0]).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(p.months[1]).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(p.months[11]).toEqual({ from: "2026-12-01", to: "2026-12-13" });
    expect(p.weekLastYear).toEqual({ from: "2025-12-08", to: "2025-12-14" }); // mêmes jours de la semaine, 52 semaines avant
    expect(p.year).toEqual({ from: "2026-01-01", to: "2026-12-13" });
    expect(p.yearLastYear).toEqual({ from: "2025-01-01", to: "2025-12-13" });
    expect(p.from).toBe("2025-01-01");
  });
  it("un lundi : la semaine se réduit au jour même ; 29 février ramené au 28 en N-1", () => {
    expect(dashboardPeriods("2026-12-07").week).toEqual({ from: "2026-12-07", to: "2026-12-07" });
    expect(dashboardPeriods("2028-02-29").monthLastYear).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
  it("une période n'est comparable que si ALTAIR recevait déjà à son premier jour", () => {
    expect(periodCovered({ from: "2025-12-01", to: "2025-12-13" }, null)).toBe(false);
    expect(periodCovered({ from: "2025-12-01", to: "2025-12-13" }, "2025-12-05")).toBe(false);
    expect(periodCovered({ from: "2025-12-01", to: "2025-12-13" }, "2025-11-20")).toBe(true);
  });
});

describe("Agrégation des réceptions (décimal exact)", () => {
  const month = { from: "2026-12-01", to: "2026-12-13" };
  const lines = [
    L("2026-12-02", "a", "Tomate", "Légumes", "10.10", "4.5"),
    L("2026-12-03", "a", "Tomate", "légumes", "0.20", "0.1"),
    L("2026-12-03", "b", "Bœuf", "Viandes", "120.00", "6"),
    L("2026-12-04", "b", "Tomate", "Légumes", "5.00", "2"),
    L("2026-12-05", "b", "Sel", null, "1.30"),
    L("2026-11-30", "a", "Tomate", "Légumes", "999.00"), // hors période
  ];
  const fees: ReceivedFee[] = [
    { date: "2026-12-03", supplierId: "a", supplierName: "A", feeHt: "15.00" },
    { date: "2026-11-01", supplierId: "a", supplierName: "A", feeHt: "50.00" },
  ];

  it("total = marchandises + frais de livraison de la période, sans flottant", () => {
    expect(totalIn(lines, fees, month).toFixed()).toBe("151.60");
    expect(
      totalIn([L("2026-12-01", "a", "x", null, "0.1"), L("2026-12-01", "a", "y", null, "0.2")], [], month).toFixed(),
    ).toBe("0.30");
  });
  it("par fournisseur : frais compris, trié, parts en %", () => {
    const r = bySupplier(lines, fees, month);
    expect(r.map((x) => [x.label, x.ht.toFixed(), x.share?.toFixed(1)])).toEqual([
      ["B", "126.30", "83.3"],
      ["A", "25.30", "16.7"],
    ]);
  });
  it("par famille : casse ignorée, « Sans famille », frais exclus", () => {
    const r = byFamily(lines, month);
    expect(r.map((x) => [x.label, x.ht.toFixed()])).toEqual([
      ["Viandes", "120.00"],
      ["Légumes", "15.30"],
      [NO_FAMILY, "1.30"],
    ]);
  });
  it("top produits : quantités et fournisseurs cumulés, limité", () => {
    const t = topProducts(lines, month, 2);
    expect(t.map((x) => [x.name, x.ht.toFixed(), x.quantity?.toString(), x.supplierNames])).toEqual([
      ["Bœuf", "120.00", "6", ["B"]],
      ["Tomate", "15.30", "6.6", ["A", "B"]],
    ]);
  });
  it("évolution N-1 par ligne : 0 si rien acheté en N-1 couvert, manquante si N-1 non couvert", () => {
    expect(changePct(Money.of("78.50"), Money.of("100"))!.toFixed(1)).toBe("-21.5");
    expect(changePct(Money.of("5"), Money.zero())).toBeNull();
    const rows = bySupplier(lines, fees, month);
    const prev = withPrevious(rows, (r) => r.key, new Map([["a", Money.of("20")]]));
    expect(prev.map((r) => [r.key, r.previous?.toFixed(), r.change?.toFixed(1) ?? null])).toEqual([
      ["b", "0.00", null],
      ["a", "20.00", "26.5"],
    ]);
    expect(withPrevious(rows, (r) => r.key, null).every((r) => r.previous === null && r.change === null)).toBe(true);
  });
  it("part nulle si le total est nul", () => {
    expect(sharePct(Money.of("5"), Money.zero())).toBeNull();
  });
});

it("C03-383 : la comparaison dit si elle porte sur les mêmes jours ou sur toute la semaine d'avant", () => {
  expect(previousWeekLabel({ from: "2026-12-21", to: "2026-12-21" })).toBe("Mêmes jours, semaine d'avant");
  expect(previousWeekLabel({ from: "2026-12-21", to: "2026-12-27" })).toBe("Semaine d'avant");
});
