import { describe, expect, it } from "vitest";
import {
  DEFAULT_CORPORATE_TAX,
  Money,
  computeHourlyProfit,
  computeOperatingResult,
  effectiveTaxRate,
  profitLineFromResult,
  type ExpenseInput,
  type SaleInput,
} from "@/lib/finance";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";
import { simulate } from "@/lib/finance/forecast";
import { share } from "@/app/(app)/finance/mon-argent/mon-argent-commun";

const jour = "2026-12-01";
const vente = (amountHt: string, i: number): SaleInput => ({
  id: `s-${i}`,
  businessDate: jour,
  amountHt,
  amountTtc: amountHt,
  covers: null,
  status: "real_unvalidated",
  batchId: "b1",
});
const charge = (category: ExpenseInput["category"], amountHt: string): ExpenseInput => ({
  id: `${category}-${amountHt}`,
  category,
  periodStart: jour,
  periodEnd: jour,
  amountHt,
  status: "real_unvalidated",
});

/** Journée avec 100 € de marchandises, 200 € de salaires et 60 € de loyer. */
function journee(heures: Record<number, string>, sansHeure: string) {
  const r = computeOperatingResult({
    period: { from: jour, to: jour },
    now: "2026-12-02T00:00:00Z",
    isDemo: false,
    lastSyncAt: null,
    sales: [...Object.values(heures), sansHeure].map(vente),
    expenses: [charge("food", "100.00"), charge("payroll", "200.00"), charge("rent", "60.00")],
  });
  const salesHtByHour = Array<string | null>(24).fill(null);
  for (const [h, v] of Object.entries(heures)) salesHtByHour[Number(h)] = v;
  return computeHourlyProfit({
    date: jour,
    day: profitLineFromResult(r, effectiveTaxRate(Money.of("0"), 1, DEFAULT_CORPORATE_TAX)),
    salesHtByHour,
    untimedHt: sansHeure,
    staffMinutes: Array<number>(24).fill(0),
    taxRatePct: null,
  });
}

describe("remboursements plus élevés que les ventes (tour 155)", () => {
  it.each([
    ["remboursements sans heure plus élevés", { 12: "300.00", 13: "200.00" }, "-600.00"],
    ["remboursements sans heure plus faibles", { 12: "300.00", 13: "200.00" }, "-400.00"],
    ["remboursements sans heure égaux aux ventes", { 12: "300.00", 13: "200.00" }, "-500.00"],
    ["heures négatives, sans vente sans heure", { 12: "100.00", 13: "-500.00" }, "0"],
    ["une seule heure négative, total positif", { 12: "700.00", 13: "-300.00" }, "0"],
    ["une seule heure négative et des ventes sans heure", { 12: "700.00", 13: "-650.00" }, "80.00"],
    ["heures négatives et ventes sans heure", { 12: "100.00", 13: "-500.00" }, "300.00"],
  ])(
    "%s : aucune heure ne porte plus que les charges du jour, et la somme reste juste (C19-406)",
    (_, heures, sans) => {
      const h = journee(heures, sans);
      const lignes = [...h.rows.map((x) => x.line), ...(h.untimedRow ? [h.untimedRow] : [])];
      for (const [cle, total] of [
        ["costOfGoods", "100"],
        ["payroll", "200"],
        ["otherCharges", "60"],
      ] as const) {
        const montants = lignes.map((l) => Money.of(l[cle].value!));
        expect(Money.sum(montants).toFixed()).toBe(Money.of(total).toFixed());
        for (const m of montants) {
          expect(m.isNegative()).toBe(false);
          expect(m.amount.lte(total)).toBe(true);
        }
      }
    },
  );

  it("la part des ventes sans heure reste entre 0 et 100 %", () => {
    expect(journee({ 12: "500.00" }, "-400.00").warnings.join(" ")).toContain("(44 % ");
  });

  it("Mon argent : pas de part des ventes quand elles sont négatives (C19-405)", () => {
    const f = (value: string | null) => ({ value }) as Parameters<typeof share>[0];
    expect(share(f("-81815.79"), f("-47146.96"))).toBeNull();
    expect(share(f("30"), f("0"))).toBeNull();
    expect(share(f("30"), f("120"))).toBe("25,0 %");
  });

  it("simulateur : des ventes négatives ne servent pas de base (C19-407)", () => {
    const s = simulate(
      {
        period: { from: jour, to: jour },
        revenueHt: "-100.00",
        revenueStatus: "real_unvalidated",
        covers: null,
        chargesByCategory: [{ category: "rent", amountHt: "60.00" }],
        lastSyncAt: null,
        isDemo: false,
      } as unknown as Parameters<typeof simulate>[0],
      { pricePct: "5" },
    );
    expect(s.lines.every((l) => l.base.value === null)).toBe(true);
  });
});

const relire = (q: string) => relireRaccourci(normaliser(q));

describe("questions d'argent à IA.LTAIR (tour 156)", () => {
  it.each([
    ["Combien de remboursements ce mois-ci ?", "remboursements en caisse ce mois ci"],
    ["Combien je perds sur les remboursements ?", "remboursements en caisse"],
    ["Remboursements clients de novembre", "remboursements en caisse de novembre"],
    ["Ticket moyen du midi comparé au soir", "ticket moyen du midi"],
    ["Combien j'ai emprunté ?", "mes emprunts"],
    ["Combien j'ai économisé par rapport à l'an dernier ?", "mes charges cette annee par rapport a l an dernier"],
    ["Et si je paie tout ?", "solde en banque apres toutes mes factures"],
  ])("« %s »", (q, lue) => {
    expect(relire(q)).toBe(lue);
  });
  it.each([
    "Remboursement du crédit",
    "Remboursement de TVA",
    "Combien de remboursements fournisseurs j'attends ?",
    "Un client demande un remboursement, je fais quoi ?",
  ])("pas les remboursements de la caisse : « %s »", (q) => {
    expect(relire(q)).not.toContain("en caisse");
  });
  it("le besoin en fonds de roulement est expliqué (C19-412)", () => {
    for (const q of ["Mon besoin en fonds de roulement", "C'est quoi le BFR ?"])
      expect(usageDemande(normaliser(q))?.titre).toBe("Le besoin en fonds de roulement");
  });
});
