import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { missingCosts, missingCostsText } from "@/lib/finance/purchases-check";
import { periodChips } from "@/lib/format/periode";
import { parseScope } from "@/lib/web/scope";
import { lirePage } from "../lire-page";

/** Audit 360°, Finance, tour 73 : les pages ouvertes au 1er et au 4 janvier 2027 (C19-236, C19-237). */
const chips = (today: string, closed = true) =>
  Object.fromEntries(periodChips(today, closed).map((c) => [c.code, `${c.from} ${c.to}`]));

describe("pastilles des écrans qui comparent des périodes", () => {
  it("s'arrêtent à hier, sans jamais finir avant d'avoir commencé", () => {
    expect(chips("2026-12-25")).toEqual({
      mois: "2026-12-01 2026-12-24",
      "mois-dernier": "2026-11-01 2026-11-30",
      "30-jours": "2026-11-25 2026-12-24",
      annee: "2026-01-01 2026-12-24",
    });
    expect(chips("2027-01-01")).toEqual({
      mois: "2027-01-01 2027-01-01",
      "mois-dernier": "2026-12-01 2026-12-31",
      "30-jours": "2026-12-02 2026-12-31",
      annee: "2027-01-01 2027-01-01",
    });
    expect(chips("2027-02-01")).toMatchObject({ mois: "2027-02-01 2027-02-01", annee: "2027-01-01 2027-01-31" });
  });
  it("vont jusqu'à aujourd'hui partout ailleurs", () => {
    expect(chips("2026-12-25", false)).toMatchObject({
      mois: "2026-12-01 2026-12-25",
      "30-jours": "2026-11-26 2026-12-25",
    });
  });
  it("une pastille est toujours allumée à l'ouverture de la page", () => {
    for (let d = 1; d <= 31; d++) {
      const today = `2026-12-${String(d).padStart(2, "0")}`;
      const { from, to } = parseScope({}, ["e"], { today, closedDays: true }).period;
      expect(Object.values(chips(today)), today).toContain(`${from} ${to}`);
    }
  });
  it("même réglage pour la période d'ouverture et les pastilles", () => {
    for (const p of ["mon-argent", "benefice", "resultat", "comptable"]) {
      const s = lirePage(`src/app/(app)/finance/${p}/page.tsx`);
      expect(s, p).toContain("{ closedDays: true }");
      expect(s, p).toMatch(/<ScopeFilter\s+closedDays/);
    }
    expect(readFileSync("src/app/(app)/finance/mon-argent/export/route.ts", "utf8")).toContain("{ closedDays: true }");
  });
});

describe("coûts pas encore connus", () => {
  const ligne = (
    revenueHt: string | null,
    costOfGoods: string | null,
    payroll: string | null,
    autres: string | null,
  ) => ({
    revenueHt: { value: revenueHt },
    costOfGoods: { value: costOfGoods },
    payroll: { value: payroll },
    otherCharges: { value: autres },
  });
  const avant = ligne("5000.00", "1500.00", "1800.00", "700.00");
  it("nommés seulement s'ils existaient sur la période comparée", () => {
    expect(missingCosts(ligne("4267.47", null, null, null), avant)).toEqual([
      "marchandises",
      "salaires",
      "autres charges",
    ]);
    expect(missingCosts(ligne("4267.47", "0.00", null, "700.00"), avant)).toEqual(["salaires"]);
    expect(missingCosts(ligne("4267.47", null, null, null), ligne("5000.00", null, null, null))).toEqual([]);
    // Aucune charge connue : le bénéfice est « Donnée manquante », il n'est pas « trop beau » (C19-360).
    expect(missingCostsText(["marchandises"], false)).toBe(
      "Pas encore de chiffre pour : marchandises. Le bénéfice ne peut pas encore être estimé.",
    );
    expect(missingCostsText(["marchandises", "salaires"])).toBe(
      "Pas encore de chiffre pour : marchandises, salaires. Le bénéfice est donc trop beau.",
    );
  });
  it("rien sans vente ou sans comparaison", () => {
    expect(missingCosts(ligne(null, null, null, null), avant)).toEqual([]);
    expect(missingCosts(ligne("4267.47", null, null, null), null)).toEqual([]);
    expect(missingCosts(ligne("4267.47", null, null, null), ligne(null, "10.00", null, null))).toEqual([]);
  });
});
