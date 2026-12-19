/**
 * Audit Finance lot 1 « Chiffres vrais » (v0.599) : CA du comptable par mois entier seulement (FI-06), relecture large
 * chaque semaine (FI-17). Données fictives.
 */
import { describe, expect, it } from "vitest";
import { booksSales } from "@/lib/services/steering/reporting";
import {
  BOOKS_FIRST_MONTHS,
  BOOKS_RECENT_MONTHS,
  BOOKS_WEEKLY_MONTHS,
  booksMonthsToRead,
} from "@/lib/pennylane/trial-balance";

const B = [
  { establishmentId: "e1", month: "2026-11", amountHt: "30000.00" },
  { establishmentId: "e1", month: "2026-12", amountHt: "12000.00" },
];
const E = new Set(["e1"]);

describe("CA du comptable par mois entier (FI-06)", () => {
  it("un mois entier dans la période compte en entier", () => {
    const r = booksSales(B, E, { from: "2026-11-01", to: "2026-11-30" }, "2026-12-18");
    expect(r.sales).toHaveLength(1);
    expect(r.sales[0]!.amountHt).toBe("30000.00");
    expect(r.sales[0]!.status).toBe("real_unvalidated");
    expect(r.cutMonths).toEqual([]);
  });
  it("un jour ou une semaine : aucun CA inventé, le mois est signalé", () => {
    const day = booksSales(B, E, { from: "2026-11-10", to: "2026-11-10" }, "2026-12-18");
    expect(day.sales).toEqual([]);
    expect(day.cutMonths).toEqual(["2026-11"]);
    const week = booksSales(B, E, { from: "2026-11-09", to: "2026-11-15" }, "2026-12-18");
    expect(week.sales).toEqual([]);
  });
  it("mois en cours entier : provisoire", () => {
    const r = booksSales(B, E, { from: "2026-12-01", to: "2026-12-31" }, "2026-12-18");
    expect(r.sales[0]!.status).toBe("provisional");
  });
  it("de date à date : seuls les mois entiers comptent", () => {
    const r = booksSales(B, E, { from: "2026-11-01", to: "2026-12-18" }, "2026-12-18");
    expect(r.sales.map((x) => x.id)).toEqual(["compta:e1:2026-11"]);
    expect(r.cutMonths).toEqual(["2026-12"]);
  });
  it("un établissement hors de la liste n'est jamais compté", () => {
    expect(booksSales(B, new Set(["e2"]), { from: "2026-11-01", to: "2026-11-30" }, "2026-12-18").sales).toEqual([]);
  });
});

describe("relecture du CA du comptable (FI-17)", () => {
  it("36 mois la première fois", () => expect(booksMonthsToRead(false, null, "2026-12-18")).toBe(BOOKS_FIRST_MONTHS));
  it("15 mois si la relecture large a une semaine ou jamais faite", () => {
    expect(booksMonthsToRead(true, null, "2026-12-18")).toBe(BOOKS_WEEKLY_MONTHS);
    expect(booksMonthsToRead(true, "2026-12-11", "2026-12-18")).toBe(BOOKS_WEEKLY_MONTHS);
  });
  it("3 mois sinon", () => expect(booksMonthsToRead(true, "2026-12-15", "2026-12-18")).toBe(BOOKS_RECENT_MONTHS));
});
