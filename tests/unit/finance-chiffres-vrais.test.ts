/**
 * Audit Finance lot 1 « Chiffres vrais » (v0.599) : CA du comptable par mois entier seulement (FI-06), relecture large
 * chaque semaine (FI-17). Données fictives.
 */
import { describe, expect, it } from "vitest";
import { booksSales } from "@/lib/services/steering/reporting-resultat";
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

describe("CA du comptable et caisse, mois par mois (C19-080, C19-081)", () => {
  const Y = { from: "2026-01-01", to: "2026-12-31" };
  const month = (m: string, amountHt: string, sharedWith?: string[]) => ({
    establishmentId: "e1",
    month: m,
    amountHt,
    sharedWith,
  });
  const till = (establishmentId: string, businessDate: string, amountHt: string) => ({
    establishmentId,
    businessDate,
    amountHt,
  });
  it("caisse branchée en cours d'année : les mois d'avant gardent le CA du comptable, sans doublon", () => {
    const books = [month("2026-05", "20000.00"), month("2026-06", "21000.00")];
    const r = booksSales(books, E, Y, "2026-12-18", [till("e1", "2026-06-12", "900.00")]);
    expect(r.sales.map((x) => [x.id, x.amountHt])).toEqual([["compta:e1:2026-05", "20000.00"]]);
  });
  it("une vente de caisse hors de la période ne masque pas le mois du comptable", () => {
    const r = booksSales(B, E, { from: "2026-11-01", to: "2026-11-30" }, "2026-12-18", [till("e1", "2026-12-02", "5")]);
    expect(r.sales).toHaveLength(1);
  });
  it("société à deux restaurants, un seul affiché : rien n'est attribué, le mois est signalé", () => {
    const r = booksSales([month("2026-11", "30000.00", ["e2"])], E, Y, "2026-12-18");
    expect(r.sales).toEqual([]);
    expect(r.sharedMonths).toEqual(["2026-11"]);
  });
  it("les deux affichés : le comptable complète la caisse, le total est celui de la société", () => {
    const both = new Set(["e1", "e2"]);
    const books = [month("2026-11", "30000.00", ["e2"])];
    const one = booksSales(books, both, Y, "2026-12-18", [
      till("e2", "2026-11-05", "1000.10"),
      till("e2", "2026-11-06", "0.20"),
    ]);
    expect(one.sales.map((x) => x.amountHt)).toEqual(["28999.70"]);
    expect(one.sharedMonths).toEqual([]);
    const all = booksSales(books, both, Y, "2026-12-18", [
      till("e1", "2026-11-05", "10"),
      till("e2", "2026-11-05", "10"),
    ]);
    expect(all.sales).toEqual([]);
    // Le comptable n'a pas fini : la caisse dépasse déjà sa saisie, jamais un montant négatif.
    expect(booksSales(books, both, Y, "2026-12-18", [till("e2", "2026-11-05", "31000")]).sales).toEqual([]);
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
