import { describe, expect, it } from "vitest";
import { TtlCache } from "@/lib/cache/ttl";
import { financeTabs } from "@/components/shell/tab-bar";

// Audit Finance du 15/12/2026, lot 3 « Directeur en 10 s » (v0.460).
describe("audit Finance lot 3", () => {
  it("F-11 : dans Finance et Trésorerie, la barre du bas est celle de Finance", () => {
    expect(financeTabs("/finance/mon-argent", { bank: true })).toEqual([
      "/finance/mon-argent",
      "/finance/factures",
      "/finance/a-payer",
      "/banque",
    ]);
    expect(financeTabs("/banque/pennylane", { bank: false })).toEqual([
      "/finance/mon-argent",
      "/finance/factures",
      "/finance/a-payer",
    ]);
    // C07-243 : sans « Voir les dépenses », « Mon argent » répond « Accès refusé ».
    expect(financeTabs("/finance/factures", { bank: false, money: false })).toEqual([
      "/finance/factures",
      "/finance/a-payer",
    ]);
    expect(financeTabs("/planning", { bank: true })).toBeNull();
    expect(financeTabs("/financement", { bank: true })).toBeNull();
    expect(financeTabs("/finance", null)).toBeNull();
  });

  it("F-23, F-25 : cache borné, entrées expirées retirées", () => {
    const c = new TtlCache<number>(1000, 2);
    c.set("a", 1, 0);
    expect(c.get("a", 500)).toBe(1);
    expect(c.get("a", 1000)).toBeUndefined();
    c.set("b", 2, 2000);
    c.set("c", 3, 2001);
    c.set("d", 4, 2002);
    expect(c.size).toBe(2);
    expect(c.get("b", 2003)).toBeUndefined(); // la plus ancienne est partie
    c.set("e", 5, 9000); // b, c, d expirés : retirés à l'écriture
    expect(c.size).toBe(1);
  });
});
