import { describe, expect, it } from "vitest";
import { matchSoldProductsByName, nameMatchKey } from "@/lib/finance/sales-name-match";
import {
  booksPayrollCharges,
  booksPayrollUsable,
  chargeRateFromBooks,
  type BooksPayrollInput,
} from "@/lib/finance/books-payroll";
import { payrollAccounts } from "@/lib/finance/sig";
import { detectPayrollOverlap, isPayrollCharge } from "@/lib/finance/double-count";
import { cashpadOffered, pathHidden, viewFor } from "@/lib/modules/packs";

const hidden = { "finance-pilotage": false, "autres-modules": false, "outils-secondaires": false } as const;

describe("Liaison des ventes aux fiches par le nom (lot A, 20/12/2026)", () => {
  const recipes = [
    { id: "r1", name: "Burger maison", course: "main" },
    { id: "r2", name: "Tarte Tatin", course: "dessert" },
    { id: "r3", name: "Sauce béarnaise", course: "preparation" },
    { id: "r4", name: "Café", course: "drink" },
    { id: "r5", name: "café", course: "drink" },
  ];
  it("relie le même nom sans tenir compte des accents, de la casse ni de la ponctuation", () => {
    expect(nameMatchKey("  Burger-Maison. ")).toBe("burger maison");
    const m = matchSoldProductsByName(
      [
        { key: "burger maison", label: "BURGER MAISON", code: "B1" },
        { key: "tarte tatin", label: "Tarte tatin !", code: null },
      ],
      recipes,
    );
    expect(m.map((x) => [x.label, x.recipeId, x.code])).toEqual([
      ["BURGER MAISON", "r1", "B1"],
      ["Tarte tatin !", "r2", null],
    ]);
  });
  it("ne propose rien si deux fiches portent le même nom, ni une préparation de base, ni un nom différent", () => {
    const m = matchSoldProductsByName(
      [
        { key: "cafe", label: "Café", code: null },
        { key: "sauce bearnaise", label: "Sauce béarnaise", code: null },
        { key: "burger", label: "Burger", code: null },
      ],
      recipes,
    );
    expect(m).toEqual([]);
  });
});

describe("Cashpad pour tous les packs qui lisent les ventes (lot B)", () => {
  it("la caisse s'ouvre avec RH, Achats ou Finance, pas avec HACCP ou Marketing seuls", () => {
    for (const packs of [["rh"], ["achats"], ["finance"], ["haccp", "achats"]]) {
      expect(cashpadOffered(viewFor(packs, hidden))).toBe(true);
      expect(pathHidden("/ventes/caisse", viewFor(packs, hidden))).toBe(false);
    }
    for (const packs of [["haccp"], ["marketing"]]) {
      expect(cashpadOffered(viewFor(packs, hidden))).toBe(false);
      expect(pathHidden("/ventes/caisse", viewFor(packs, hidden))).toBe(true);
    }
  });
  it("les autres pages des ventes restent dans le pack Finance", () => {
    expect(pathHidden("/ventes/analyse", viewFor(["rh", "achats"], hidden))).toBe(true);
    expect(pathHidden("/ventes/analyse", viewFor(["finance"], hidden))).toBe(false);
  });
  it("« Ventes ↔ fiches » s'ouvre avec le pack Achats ; la rentabilité de la carte reste masquée", () => {
    expect(pathHidden("/menus/correspondances", viewFor(["achats"], hidden))).toBe(false);
    expect(pathHidden("/menus/correspondances", viewFor(["rh"], hidden))).toBe(true);
    expect(pathHidden("/menus/engineering", viewFor(["achats"], hidden))).toBe(true);
  });
});

describe("Salaires du comptable (lot C)", () => {
  const lines = [
    { number: "641100", label: "Salaires", debits: "20000.00", credits: "0" },
    { number: "644000", label: "Rémunération du gérant", debits: "2000.00", credits: "0" },
    { number: "645100", label: "URSSAF", debits: "7000.00", credits: "100.00" },
    { number: "647500", label: "Médecine du travail", debits: "150.00", credits: "0" },
    { number: "648000", label: "Autres", debits: "50.00", credits: "0" },
    { number: "625100", label: "Déplacements", debits: "300.00", credits: "0" },
  ];
  it("lit rémunérations, charges sociales et tout le personnel dans la balance", () => {
    expect(payrollAccounts(lines)).toEqual({ wages: "22000.00", social: "7100.00", total: "29100.00" });
  });

  const books = {
    "2026-09": { wages: "20000.00", social: "8000.00", total: "28000.00" },
    "2026-10": { wages: "21000.00", social: "8500.00", total: "29500.00" },
    "2026-11": { wages: "22000.00", social: "8800.00", total: "30800.00" },
    "2026-12": { wages: "10000.00", social: "4000.00", total: "14000.00" },
    "2026-08": { wages: "19000.00", social: "0.00", total: "19000.00" },
  };
  it("coefficient = charges sociales ÷ salaires des 3 derniers mois finis, au centième", () => {
    // (8000 + 8500 + 8800) ÷ (20000 + 21000 + 22000) = 40,158… %
    expect(chargeRateFromBooks(books, "2026-12-20")).toEqual({
      pct: "40.16",
      months: ["2026-09", "2026-10", "2026-11"],
    });
  });
  it("le mois en cours et un mois sans charges sociales ne comptent jamais", () => {
    expect(booksPayrollUsable("2026-12", books["2026-12"], "2026-12-20")).toBe(false);
    expect(booksPayrollUsable("2026-08", books["2026-08"], "2026-12-20")).toBe(false);
    expect(chargeRateFromBooks({ "2026-12": books["2026-12"] }, "2026-12-20").pct).toBeNull();
  });
  it("un rapport invraisemblable n'est pas repris", () => {
    const r = chargeRateFromBooks(
      { "2026-11": { wages: "1000.00", social: "950.00", total: "1950.00" } },
      "2026-12-20",
    );
    expect(r.pct).toBeNull();
  });

  const inputs: BooksPayrollInput[] = Object.entries(books).map(([month, payroll]) => ({
    establishmentId: "e1",
    month,
    payroll,
  }));
  it("les mois finis deviennent une charge salariale réelle ; une saisie du même mois l'emporte", () => {
    const out = booksPayrollCharges(inputs, new Set(["e1"]), { from: "2026-10-01", to: "2026-12-31" }, "2026-12-20", [
      { establishmentId: "e1", periodStart: "2026-10-01", periodEnd: "2026-10-31", status: "real_unvalidated" },
    ]);
    expect(out.map((x) => [x.periodStart, x.periodEnd, x.amountHt, x.status])).toEqual([
      ["2026-11-01", "2026-11-30", "30800.00", "real_unvalidated"],
    ]);
    expect(isPayrollCharge(out[0]!)).toBe(true);
  });
  it("la charge du comptable remplace l'estimation du planning sur les jours du mois", () => {
    const [charge] = booksPayrollCharges(
      inputs,
      new Set(["e1"]),
      { from: "2026-11-01", to: "2026-11-30" },
      "2026-12-20",
      [],
    );
    const r = detectPayrollOverlap(
      [charge!],
      [
        { establishmentId: "e1", date: "2026-11-10" },
        { establishmentId: "e1", date: "2026-11-11" },
      ],
      { from: "2026-11-01", to: "2026-11-30" },
      () => true,
    );
    expect(r.kept.map((k) => k.id)).toEqual([charge!.id]);
    expect([...(r.replacedDays.get("e1") ?? [])].sort()).toEqual(["2026-11-10", "2026-11-11"]);
  });
});
