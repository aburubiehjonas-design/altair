import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import {
  attainmentPct,
  chargesWithoutSales,
  taxBelowLines,
  isLoanAccount,
  loansFromBalance,
  yearGoal,
  type Figure,
  type ProfitLine,
} from "@/lib/finance";
import { buildMoneyExport } from "@/lib/services/finance/money-export";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxDoc } from "@/lib/reports/xlsx";
import type { MyMoney } from "@/lib/services/team/my-money";

// Audit 360° chantier 19 : résultats attendus posés à la main.
const l = (number: string, debits: string, credits: string, label = number) => ({ number, label, debits, credits });

describe("emprunts lus dans la balance (C19-012)", () => {
  it("retient la classe 16 hors dépôts, primes et intérêts courus", () => {
    expect(["164000", "161", "1675", "168100"].every(isLoanAccount)).toBe(true);
    expect(["165000", "169000", "168800", "455000", "661100"].some(isLoanAccount)).toBe(false);
  });

  it("capital restant dû, capital remboursé et intérêts", () => {
    // Ouverture 80 000 €, 6 échéances de 1 250,10 € de capital : reste 80 000 − 7 500,60 = 72 499,40 €.
    const r = loansFromBalance([
      l("101000", "0", "10000"),
      l("164100", "7500.60", "80000", "Prêt travaux"),
      l("164200", "1000", "4000", "Prêt four"),
      l("168800", "0", "55"),
      l("661100", "812.45", "12.45"),
    ]);
    expect(r.loans).toEqual([
      { number: "164100", label: "Prêt travaux", repaid: "7500.60", remaining: "72499.40" },
      { number: "164200", label: "Prêt four", repaid: "1000.00", remaining: "3000.00" },
    ]);
    expect(r).toMatchObject({ repaid: "8500.60", remaining: "75499.40", interest: "800.00" });
  });

  it("sans soldes d'ouverture, le reste à rembourser est inconnu, jamais 0 ni négatif", () => {
    const r = loansFromBalance([l("164100", "7500", "0"), l("661100", "800", "0")]);
    expect(r).toMatchObject({ repaid: "7500.00", remaining: null, interest: "800.00" });
    // À-nouveaux passés mais un prêt débiteur : ce prêt et le total restent inconnus.
    const partly = loansFromBalance([l("101000", "0", "1"), l("164100", "10", "50"), l("164200", "10", "0")]);
    expect(partly.loans.map((x) => x.remaining)).toEqual(["40.00", null]);
    expect(partly.remaining).toBeNull();
  });

  it("aucun compte d'emprunt : rien à afficher", () => {
    expect(loansFromBalance([l("101000", "0", "1")])).toMatchObject({ loans: [], remaining: null });
  });
});

describe("objectif annuel (C19-013)", () => {
  const months = (id: string, v: string, skip?: number) =>
    Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, "0")}-01`,
      establishmentId: id,
      revenueHt: i + 1 === skip ? null : v,
    }));

  it("somme des mois, mois en cours au prorata", () => {
    // 11 mois × 31 000 + 31 000 × 23/31 = 341 000 + 23 000.
    expect(yearGoal(months("a", "31000"), ["a"], 2026, "2026-12-23")).toEqual({
      target: "372000.00",
      targetToDate: "364000.00",
      missingMonths: [],
    });
  });

  it("deux restaurants, un mois à venir manquant : année inconnue, objectif à ce jour connu", () => {
    const g = yearGoal([...months("a", "1000"), ...months("b", "500", 12)], ["a", "b"], 2026, "2026-02-14");
    // Janvier 1 500 + février 1 500 × 14/28 = 2 250.
    expect(g).toEqual({ target: null, targetToDate: "2250.00", missingMonths: ["2026-12"] });
  });

  it("mois écoulé manquant ou année à venir : objectif à ce jour inconnu", () => {
    expect(yearGoal(months("a", "1000", 1), ["a"], 2026, "2026-02-14").targetToDate).toBeNull();
    expect(yearGoal(months("a", "1000"), ["a"], 2026, "2025-12-31")).toMatchObject({
      target: "12000.00",
      targetToDate: null,
    });
    // Année passée : l'objectif à ce jour est celui de l'année entière.
    expect(yearGoal(months("a", "1000"), ["a"], 2026, "2027-03-01").targetToDate).toBe("12000.00");
  });

  it("pourcentage atteint", () => {
    expect(attainmentPct("345800", "364000")).toBe("95.0");
    expect(attainmentPct("1", "3")).toBe("33.3");
    expect(attainmentPct(null, "3")).toBeNull();
    expect(attainmentPct("1", "0")).toBeNull();
  });
});

describe("export de Mon argent (C19-015)", () => {
  const f = (value: string | null) => ({ value, warnings: [], sources: [] }) as unknown as Figure;
  const line = (ca: string | null, achats: string | null, paie: string | null, autres: string, profit: string | null) =>
    ({
      revenueHt: f(ca),
      costOfGoods: f(achats),
      payroll: f(paie),
      otherCharges: f(autres),
      profitBeforeTax: f(profit),
    }) as ProfitLine;
  const day = (d: string, l1: ProfitLine, prev: ProfitLine | null) => ({
    key: d,
    label: d,
    period: { from: d, to: d },
    line: l1,
    compare: prev ? { period: { from: d, to: d }, line: prev } : null,
  });
  const data = {
    period: { from: "2026-12-01", to: "2026-12-02" },
    years: [
      { label: "2026", cards: [{ key: "revenue", amount: f("1500.00") }] },
      { label: "2025", cards: [] },
    ],
    breakdown: {
      hourly: null,
      period: { from: "2026-12-01", to: "2026-12-02" },
      rows: [
        day("2026-12-01", line("1000", "300", "350.5", "100", "249.5"), line("900", null, "300", "100", null)),
        day("2026-12-02", line("500", "200", null, "400", "-100"), null),
      ],
      total: day("t", line("1499.99", "500", "350.5", "500", "149.5"), null),
    },
  } as unknown as MyMoney;
  const table = buildMoneyExport(data, { scopeName: "Café de l'Été", today: "2026-12-23", granularity: "day" })!;

  it("lignes, manques écrits en toutes lettres et total égal aux cartes", () => {
    expect(table.fileBase).toBe("mon-argent-cafe-de-l-ete-2026-12-01-2026-12-02");
    expect(table.rows).toEqual([
      ["01/12/2026", "1000,00", "300,00", "350,50", "100,00", "249,50", "900,00", "Donnée manquante"],
      [
        "02/12/2026",
        "500,00",
        "200,00",
        "Donnée manquante",
        "400,00",
        "-100,00",
        "Donnée manquante",
        "Donnée manquante",
      ],
      ["Total", "1500,00", "500,00", "350,50", "500,00", "149,50", "Donnée manquante", "Donnée manquante"],
    ]);
  });

  it("Excel : les montants sont de vrais nombres, négatifs compris", async () => {
    const xml = strFromU8(
      unzipSync(await xlsxDoc("Mon argent", table.head, table.rows, { moneyColumns: table.money }))[
        "xl/worksheets/sheet1.xml"
      ]!,
    );
    expect(xml).toContain('<c r="F3" s="2"><v>-100.00</v></c>');
    expect(xml).toContain("Donnée manquante");
  });

  it("achats incomplets : l'alerte de la page suit le fichier", () => {
    const year = (label: string, purchases: string) => ({
      label,
      cards: [
        { key: "revenue", amount: f("10000") },
        { key: "purchases", amount: f(purchases) },
      ],
    });
    const gap = { ...data, years: [year("2026", "100"), year("2025", "3000")] } as unknown as MyMoney;
    const opts = { scopeName: "x", today: "2026-12-23", granularity: "day" };
    expect(buildMoneyExport(gap, opts)!.note).toMatch(
      /Achats sans doute incomplets : 1(,0)? % du CA, contre 30(,0)? % en 2025/,
    );
    expect(buildMoneyExport(gap, { ...opts, withNote: true })!.rows.at(-2)![0]).toMatch(/Bénéfice trop haut/);
    expect(table.footer).toBe("Estimation ALTAIR du 23/12/2026");
    // C19-138 : ventes en retard, sauf chiffre d'affaires repris au comptable.
    const salesNote = "Ventes pas toutes reçues : test.";
    expect(buildMoneyExport(data, { ...opts, salesNote })!.note).toContain(salesNote);
    // C19-220 : livraison sans facture, dite sur la page, dite aussi dans le fichier.
    const livraison = "1 livraison reçue sans facture (396,00 € HT : Metro) : elle n'est pas comptée dans les charges.";
    const total = data.breakdown!.total;
    const uninvoiced = {
      ...data,
      breakdown: {
        ...data.breakdown!,
        total: {
          ...total,
          line: { ...total.line, profitBeforeTax: { ...total.line.profitBeforeTax, warnings: ["Autre.", livraison] } },
        },
      },
    } as unknown as MyMoney;
    expect(buildMoneyExport(uninvoiced, opts)!.note).toBe(livraison);
    const books = { ...data, years: [{ ...data.years[0]!, revenueFromBooks: true }] } as unknown as MyMoney;
    expect(buildMoneyExport(books, { ...opts, salesNote })!.note).toBeNull();
  });

  it("jour sans vente : ses charges, comptées dans le total seulement, sont dites (C19-148)", () => {
    const closed = {
      ...data,
      breakdown: {
        ...data.breakdown!,
        rows: [
          data.breakdown!.rows[0]!,
          day("2026-12-02", line(null, null, "350.5", "100.25", null), null),
          day("2026-12-03", line(null, null, null, "0", null), null),
        ],
      },
    } as unknown as MyMoney;
    const note = buildMoneyExport(closed, { scopeName: "x", today: "2026-12-23", granularity: "day" })!.note!;
    expect(note.replace(/\s/g, " ")).toBe("1 jour sans vente : 450,75 € de charges, comptées dans le total seulement.");
    expect(table.note).toBeNull();
    const { rows, total } = closed.breakdown!;
    expect(chargesWithoutSales(rows, total.line, "month")).toMatch(/^1 mois sans vente/);
    expect(chargesWithoutSales(rows, line(null, null, null, "1", null), "day")).toBeNull();
  });

  it("impôt : une ligne en perte n'en porte pas, l'écart avec le total est dit (C19-496)", () => {
    const row = (profit: string | null, tax: string | null) => ({
      line: { profitBeforeTax: f(profit), tax: f(tax) } as ProfitLine,
    });
    const dit = (rows: ReturnType<typeof row>[], tax: string | null, unit: "day" | "week" | "month" | "hour" = "day") =>
      taxBelowLines(rows, { tax: f(tax) }, unit)?.replace(/\s/g, " ") ?? null;
    const gain = row("1000", "250");
    expect(dit([gain, row("-400", "0")], "150")).toBe(
      "1 jour en perte, sans impôt sur sa ligne. L'impôt du total se calcule sur la période entière : 100,00 € de moins que la somme des lignes.",
    );
    expect(dit([gain, row("-400", "0"), row("-10", "0")], "147.50", "week")).toMatch(
      /^2 semaines en perte, sans impôt sur leurs lignes\. .* 102,50 € de moins/,
    );
    // Des charges sans vente réduisent aussi l'impôt du total.
    expect(dit([gain, row(null, null)], "150")).toMatch(/^L'impôt du total/);
    // Rien à dire : au centime près, impôt inconnu, détail par heure.
    expect(dit([gain, gain], "499.98")).toBeNull();
    expect(dit([gain], null)).toBeNull();
    expect(dit([gain, row("-400", "0")], "150", "hour")).toBeNull();
  });

  it("jour vendu sans achats ni salaires connus : jamais dit « sans vente » (C11-146)", () => {
    const { rows, total } = data.breakdown!;
    const vendu = day("2026-12-06", line("5480.32", null, null, "85.95", null), null);
    const ferme = day("2026-12-07", line(null, null, "350.5", "100.25", null), null);
    const dit = (r: typeof rows) => chargesWithoutSales(r, total.line, "day")?.replace(/\s/g, " ") ?? null;
    expect(dit([...rows, vendu])).toBe(
      "1 jour avec des ventes, sans achats ni salaires connus : résultat non calculé sur cette ligne, ventes comptées dans le total.",
    );
    expect(dit([vendu, ferme, vendu])).toBe(
      "1 jour sans vente : 450,75 € de charges, comptées dans le total seulement. 2 jours avec des ventes, sans achats ni salaires connus : résultat non calculé sur ces lignes, ventes comptées dans le total.",
    );
  });

  it("détail par heure : les ventes sans heure ont leur ligne, la somme fait la journée (C19-109)", () => {
    const hourly = {
      ...data,
      breakdown: {
        ...data.breakdown!,
        hourly: {
          date: "2026-12-01",
          compareDate: null,
          previous: null,
          current: {
            rows: [{ hour: 12, label: "12 h – 13 h", line: line("700", "210", "250.5", "70", "169.5") }],
            untimedRow: line("300", "90", "100", "30", "80"),
          },
        },
      },
    } as unknown as MyMoney;
    const t = buildMoneyExport(hourly, { scopeName: "x", today: "2026-12-23", granularity: "hour" })!;
    expect(t.rows.map((r) => [r[0], r[1], r[5]])).toEqual([
      ["12 h – 13 h", "700,00", "169,50"],
      ["Ventes sans heure", "300,00", "80,00"],
      ["Journée du 01/12/2026", "1000,00", "249,50"],
    ]);
  });

  it("PDF lisible, et rien sans détail", async () => {
    const bytes = await renderExportPdf(table);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(
      buildMoneyExport({ ...data, breakdown: null }, { scopeName: "x", today: "2026-12-23", granularity: "day" }),
    ).toBeNull();
  });
});
