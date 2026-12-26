/** Finance, tour 94 (C19-291 à C19-294) : le fichier Excel de Mon argent se suffit à lui-même. */
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import type { Figure, ProfitLine } from "@/lib/finance";
import { missingCosts, uncountedCosts } from "@/lib/finance/purchases-check";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { buildMoneyExport } from "@/lib/services/finance/money-export";
import type { MyMoney } from "@/lib/services/team/my-money";

const f = (value: string | null) => ({ value, warnings: [], sources: [] }) as unknown as Figure;
const ligne = (ca: string | null, achats: string | null, paie: string | null, autres: string | null, reste: string) =>
  ({
    revenueHt: f(ca),
    costOfGoods: f(achats),
    payroll: f(paie),
    otherCharges: f(autres),
    profitBeforeTax: f(reste),
  }) as ProfitLine;
const donnees = (l: ProfitLine, avant: ProfitLine | null) =>
  ({
    period: { from: "2026-11-01", to: "2026-11-01" },
    years: [],
    breakdown: {
      rows: [{ key: "2026-11-01", period: { from: "2026-11-01", to: "2026-11-01" }, label: "1", line: l }],
      total: { line: l, compare: avant && { line: avant } },
      hourly: null,
    },
  }) as unknown as MyMoney;
const opts = { scopeName: "Chez Nino", today: "2026-11-02", granularity: "day" };
const seulesVentes = ligne("1000", null, null, null, "1000");

describe("coûts sans aucun chiffre", () => {
  it("sont dits, sans répéter ceux connus l'an dernier", () => {
    const avant = ligne("900", "300", null, null, "600");
    expect(missingCosts(seulesVentes, avant)).toEqual(["marchandises"]);
    expect(uncountedCosts(seulesVentes, avant)).toEqual(["salaires", "autres charges"]);
    expect(uncountedCosts(seulesVentes, null)).toEqual(["marchandises", "salaires", "autres charges"]);
    expect(uncountedCosts(ligne("1000", "0", "10", "5", "985"), null)).toEqual([]);
    expect(uncountedCosts(ligne(null, null, null, null, "0"), null)).toEqual([]);
  });
});

describe("fichier de Mon argent", () => {
  it("dans Excel : le restaurant, la période et « estimation » sont écrits sous le total", async () => {
    const t = buildMoneyExport(donnees(seulesVentes, null), { ...opts, withNote: true })!;
    expect(t.rows.map((r) => r[0])).toEqual([
      "01/11/2026",
      "Total",
      "Aucun chiffre pour : marchandises, salaires, autres charges. Le bénéfice ne les compte pas.",
      "Mon argent - Chez Nino. Du 01/11/2026 au 01/11/2026, montants HT. Estimation de gestion : la comptabilité officielle est dans Pennylane.",
    ]);
    expect(t.tail).toBe(3);
    const xml = strFromU8(
      unzipSync(await xlsxDoc("Mon argent", t.head, t.rows, { moneyColumns: t.money, tail: t.tail }))[
        "xl/worksheets/sheet1.xml"
      ]!,
    );
    // Le total et les remarques ne se trient pas avec les jours, et ne donnent pas 60 caractères de large à la date.
    expect(xml).toContain('<autoFilter ref="A1:H2"/>');
    expect(xml).toContain('<col min="1" max="1" width="12"');
  });
  it("dit que l'année comparée n'est pas complète", () => {
    const t = buildMoneyExport(donnees(seulesVentes, null), {
      ...opts,
      startNote: "Premières ventes connues : le 16/11/2025.",
    })!;
    expect(t.note).toContain("un an avant : Premières ventes connues : le 16/11/2025.");
  });
  it("dans le PDF : ces mentions ont déjà leur place", () => {
    const t = buildMoneyExport(donnees(seulesVentes, null), opts)!;
    expect(t.rows).toHaveLength(2);
    expect(t.note).toContain("Le bénéfice ne les compte pas.");
    expect(t.subtitle).toContain("Estimation de gestion");
  });
});
