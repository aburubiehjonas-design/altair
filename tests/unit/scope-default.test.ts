import { describe, expect, it } from "vitest";
import { periodChips } from "@/lib/format/periode";
import { closedDaysPeriod, parseScope } from "@/lib/web/scope";

describe("Période par défaut des écrans de comparaison (UX-002)", () => {
  it("jours clos : du 1er à hier ; les 5 premiers jours, le mois précédent entier", () => {
    expect(closedDaysPeriod("2026-12-02")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(closedDaysPeriod("2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(closedDaysPeriod("2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(closedDaysPeriod("2026-12-06")).toEqual({ from: "2026-12-01", to: "2026-12-05" });
    expect(closedDaysPeriod("2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-30" });
  });
  it("parseScope : jours clos seulement si demandé, période choisie respectée", () => {
    expect(parseScope({}, ["e"], { today: "2026-12-02" })).toMatchObject({
      period: { from: "2026-12-01", to: "2026-12-02" },
      defaulted: true,
    });
    expect(parseScope({}, ["e"], { today: "2026-12-02", closedDays: true })).toMatchObject({
      period: { from: "2026-11-01", to: "2026-11-30" },
      defaulted: true,
    });
    expect(
      parseScope({ from: "2026-12-01", to: "2026-12-02" }, ["e"], { closedDays: true, today: "2026-12-02" }),
    ).toMatchObject({ period: { from: "2026-12-01", to: "2026-12-02" }, defaulted: false });
  });
  it("listes de ventes : le 1er du mois montre le mois fini, jamais une page vide (C19-387)", () => {
    const lire = (today: string, sp = {}) => parseScope(sp, ["e"], { today, salesDays: true }).period;
    expect(lire("2027-01-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(lire("2027-01-02")).toEqual({ from: "2027-01-01", to: "2027-01-02" });
    expect(lire("2027-01-01", { from: "2027-01-01", to: "2027-01-01" })).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
  });
  it("registres HACCP : 30 jours, comme la pastille ; le 1er du mois montre encore la veille (tour 172)", () => {
    const lire = (today: string, sp = {}) => parseScope(sp, ["e"], { today, trenteJours: true }).period;
    expect(lire("2027-01-01")).toEqual({ from: "2026-12-03", to: "2027-01-01" });
    for (const jour of ["2027-01-01", "2027-03-01", "2026-12-28"]) {
      const { from, to } = periodChips(jour).find((x) => x.code === "30-jours")!;
      expect(lire(jour)).toEqual({ from, to });
    }
    expect(lire("2027-01-01", { from: "2027-01-01", to: "2027-01-01" }).from).toBe("2027-01-01");
    expect(lire("2027-01-20", { to: "2027-01-15" })).toEqual({ from: "2027-01-01", to: "2027-01-15" });
  });
  it("une seule borne dans l'adresse : l'autre est complétée sans la règle des jours clos", () => {
    expect(parseScope({ from: "2026-12-01" }, ["e"], { closedDays: true, today: "2026-12-02" })).toMatchObject({
      period: { from: "2026-12-01", to: "2026-12-02" },
      error: null,
    });
    expect(parseScope({ to: "2026-10-15" }, ["e"], { closedDays: true, today: "2026-12-02" })).toMatchObject({
      period: { from: "2026-10-01", to: "2026-10-15" },
      error: null,
    });
  });
  it("une année hors limites (9999) applique la période par défaut au lieu d'une page en erreur", () => {
    const r = parseScope({ to: "9999-12-31" }, ["e"], { today: "2026-12-02" });
    expect(r.period).toEqual({ from: "2026-12-01", to: "2026-12-02" });
    expect(r.error).toContain("Période invalide");
    expect(r.error).not.toContain("..");
  });
});
