import { describe, expect, it } from "vitest";
import { applySupplierCredits, creditNotes, creditSuffix } from "@/lib/bank/supplier-credits";
import { habitualOutflows, type PastTx } from "@/lib/bank/habitual";
import { Money } from "@/lib/finance";

const bill = (id: string, supplier: string | null, due: string, amount: string) => ({
  id,
  supplier,
  due,
  amount: Money.of(amount),
});
const credit = (supplier: string | null, number: string | null, date: string, amount: string) => ({
  supplier,
  number,
  date,
  amount: Money.of(amount),
});

describe("avoirs fournisseurs (C19-017)", () => {
  it("déduit de la plus proche échéance, puis de la suivante", () => {
    const r = applySupplierCredits(
      [bill("b", "Metro", "2026-12-20", "300.00"), bill("a", " METRO ", "2026-12-05", "100.00")],
      [credit("Metro", "A-1", "2026-12-01", "150.10")],
    );
    expect(r.rest.get("a")!.toFixed()).toBe("0.00");
    expect(r.rest.get("b")!.toFixed()).toBe("249.90");
    expect(r.usedOn.get("b")).toEqual(["A-1"]);
    expect([r.used.toFixed(), r.unused.toFixed()]).toEqual(["150.10", "0.00"]);
  });
  it("jamais une entrée d'argent : le reste et les autres fournisseurs ne comptent pas", () => {
    const r = applySupplierCredits(
      [
        bill("a", "Metro", "2026-12-05", "100.00"),
        bill("b", "Primeur", "2026-12-05", "80.00"),
        bill("c", null, "2026-12-05", "5.00"),
      ],
      [credit("Metro", "A-1", "2026-12-01", "250.00"), credit(null, null, "2026-12-01", "40.00")],
    );
    expect(["a", "b", "c"].map((k) => r.rest.get(k)!.toFixed())).toEqual(["0.00", "80.00", "5.00"]);
    expect(creditNotes(r)).toEqual([
      "Avoirs fournisseurs déduits : 100,00 €.",
      "Avoirs non comptés : 190,00 €, sans facture à payer chez le même fournisseur.",
    ]);
  });
  it("sans avoir : rien à dire", () => {
    const r = applySupplierCredits([bill("a", "Metro", "2026-12-05", "100.00")], []);
    expect(r.rest.get("a")!.toFixed()).toBe("100.00");
    expect(creditNotes(r)).toEqual([]);
    expect(creditSuffix(undefined)).toBe("");
    expect(creditSuffix(["A-1", "A-2"])).toBe(" · avoirs A-1, A-2 déduits");
  });
});

it("sorties habituelles : une prévision d'un an compte douze salaires, pas six", () => {
  const tx = (date: string): PastTx => ({ date, amount: "-1000.00", category: "salaires", invoiced: false });
  const past = [tx("2026-09-30"), tx("2026-10-31"), tx("2026-11-30")];
  const flows = habitualOutflows(past, "2026-12-10", "2027-12-09", new Set());
  expect(flows).toHaveLength(12);
  expect(flows.at(-1)!.date).toBe("2027-11-30");
});

it("C19-023 : un loyer payé d'avance le 30 novembre compte pour décembre", () => {
  const rent = (date: string): PastTx => ({ date, amount: "-3000.00", category: "loyer", invoiced: false });
  const past = [rent("2026-09-01"), rent("2026-10-01"), rent("2026-11-02"), rent("2026-11-30")];
  expect(habitualOutflows(past, "2026-12-23", "2027-01-21", new Set()).map((f) => [f.date, f.amount])).toEqual([
    ["2027-01-02", "-3000.00"],
  ]);
  // Payé le dernier jour de chaque mois : rien n'est déplacé.
  const end = [rent("2026-09-30"), rent("2026-10-30"), rent("2026-11-30")];
  expect(habitualOutflows(end, "2026-12-23", "2027-01-21", new Set()).map((f) => f.date)).toEqual(["2026-12-30"]);
});

it("C19-024 : acompte le 15 et solde le 3 restent deux échéances", () => {
  const pay = (date: string, amount: string): PastTx => ({ date, amount, category: "salaires", invoiced: false });
  const past = ["2026-09", "2026-10", "2026-11"].flatMap((m) => {
    const next = { "2026-09": "2026-10", "2026-10": "2026-11", "2026-11": "2026-12" }[m]!;
    return [pay(`${m}-15`, "-2000.00"), pay(`${next}-03`, "-7000.00")];
  });
  past.push(pay("2026-12-15", "-2000.00"));
  expect(habitualOutflows(past, "2026-12-23", "2027-01-31", new Set()).map((f) => [f.date, f.amount])).toEqual([
    ["2027-01-03", "-7000.00"],
    ["2027-01-15", "-2000.00"],
  ]);
});
