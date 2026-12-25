import { describe, expect, it } from "vitest";
import { isCashpadSynthese, monthOf, readCashpadSynthese } from "@/lib/imports/cashpad-synthese";
import { monthDetail, monthSummaries } from "@/lib/finance/sales-history";

/**
 * Onglets rédigés à la main sur la disposition des exports « Synthèse » de Cashpad (relevée le 20/12/2026) ; tous les
 * chiffres sont inventés.
 */
const block = (title: string, grouping = "Par mois", basis = "HT") => [
  [title],
  ["Rapport"],
  ["Restaurant exemple"],
  [`Regroupement : ${grouping}`],
  ["Période du 1 janv. 2025 au 28 févr. 2026"],
  ["Filtres jours : non utilisé"],
  ["Filtres horaires : non utilisé"],
  ["Autres filtres : non utilisé"],
  [`TTC/HT : ${basis}`],
  [" "],
  [],
];
const sheet = (name: string, rows: string[][]) => ({ name, rows });

const CA = sheet("CA", [
  ...block("Chiffre d'affaire par date"),
  ["Date", "Ticket moyen", "CA", "Nb couverts", "Nb tickets", "Couvert moyen"],
  ["01/01/2025 01:00:00", "20", "1000", "40", "50", "25"],
  ["01/02/2026 01:00:00", "22", "1210", "44", "55", "27.5"],
  ["01/01/2026 01:00:00", "21", "1100.5", "", "", ""],
  ["Total", "", "", "", "", ""],
]);
const TVA = sheet("TVA", [
  ...block("Répartition des taux de TVA par date"),
  ["Date", "5.5", "", "", "10", "", ""],
  [],
  ["", "TTC", "HT", "Taxes", "TTC", "HT", "Taxes"],
  ["01/01/2026 01:00:00", "10.55", "10", "0.55", "1199.55", "1090.5", "109.05"],
  ["Total"],
]);
const PROD = sheet("Produits", [
  ...block("Ventes par produit par date"),
  ["Catégorie", "Produit", "01/01/2026 01:00:00", "", "01/02/2026 01:00:00", ""],
  [],
  ["", "", "Quantité", "Montant", "Quantité", "Montant"],
  ["PLATS", "Burger", "10", "150", "", ""],
  ["PLATS", "Salade", "4", "48.5", "2", "24"],
  ["Total", ""],
]);
const CAT = sheet("Catégories", [
  ...block("Ventes par categorie de produit par date"),
  ["Date", "PLATS", "", "DESSERTS", ""],
  [],
  ["", "Quantité", "Montant", "Quantité", "Montant"],
  ["01/01/2026 01:00:00", "14", "198.5", "3", "18"],
]);
const REG = sheet("Règlements", [
  ...block("Cumul des montants par methode de paiement par date"),
  ["Date", "C.B", "", "ESPECES", ""],
  [],
  ["", "Quantité", "CA", "Quantité", "CA"],
  ["01/01/2026 01:00:00", "40", "1000", "10", "210.05"],
]);

describe("exports « Synthèse » Cashpad (v0.657.0)", () => {
  it("reconnaît un rapport Cashpad et seulement lui", () => {
    expect(isCashpadSynthese([CA])).toBe(true);
    expect(
      isCashpadSynthese([
        sheet("x", [
          ["date", "montant"],
          ["02/11/2026", "10"],
        ]),
      ]),
    ).toBe(false);
  });

  it("mois : 1er du mois, heure du soir ramenée au lendemain, autre jour refusé", () => {
    expect(monthOf("01/03/2025 01:00:00")).toBe("2025-03-01");
    expect(monthOf("31/12/2025 23:00:00")).toBe("2026-01-01");
    expect(monthOf("15/03/2025")).toBeNull();
    expect(monthOf("Total")).toBeNull();
  });

  it("lit CA, TVA, produits, catégories et règlements, montants exacts en décimal", () => {
    const r = readCashpadSynthese([CA, TVA, PROD, CAT, REG]);
    expect(r.basis).toBe("HT");
    expect(r.reports.sort()).toEqual(["Chiffre d'affaire", "Règlements", "TVA", "Ventes produits"]);
    const total = r.rows.find((x) => x.kind === "total" && x.month === "2026-01-01")!;
    expect(total).toMatchObject({ amountHt: "1100.5", amountTtc: null, tickets: null, covers: null });
    expect(r.rows.filter((x) => x.kind === "vat").map((x) => [x.label, x.amountHt, x.vat, x.amountTtc])).toEqual([
      ["5.5", "10", "0.55", "10.55"],
      ["10", "1090.5", "109.05", "1199.55"],
    ]);
    expect(r.rows.filter((x) => x.kind === "product").map((x) => [x.month, x.label, x.quantity, x.amountHt])).toEqual([
      ["2026-01-01", "Burger", "10", "150"],
      ["2026-01-01", "Salade", "4", "48.5"],
      ["2026-02-01", "Salade", "2", "24"],
    ]);
    expect(r.rows.filter((x) => x.kind === "category").map((x) => x.category)).toEqual(["PLATS", "DESSERTS"]);
    // Un règlement est de l'argent encaissé : rangé en TTC même quand l'export est en HT.
    expect(r.rows.filter((x) => x.kind === "payment").map((x) => [x.label, x.amountTtc, x.amountHt])).toEqual([
      ["C.B", "1000", null],
      ["ESPECES", "210.05", null],
    ]);
  });

  it("export TTC rangé en TTC ; export sans regroupement par mois refusé avec un conseil", () => {
    const ttc = readCashpadSynthese([
      sheet("CA", [...block("Chiffre d'affaire par date", "Par mois", "TTC"), ...CA.rows.slice(11)]),
    ]);
    expect(ttc.basis).toBe("TTC");
    expect(ttc.rows[0]).toMatchObject({ amountHt: null, amountTtc: "1000" });
    const day = sheet("CA", [...block("Chiffre d'affaire par date", "Par jour"), ...CA.rows.slice(11)]);
    expect(() => readCashpadSynthese([day])).toThrow(/Regroupement : Par mois/);
    const other = sheet("x", [...block("Répartition par utilisateur"), ["Utilisateur", "CA"], ["Léa", "10"]]);
    expect(() => readCashpadSynthese([other])).toThrow(/sans onglet mensuel lisible/);
  });

  it("résumé du mois : N−1, évolution, ticket moyen, TVA et encaissé ; donnée absente jamais à 0", () => {
    const r = readCashpadSynthese([CA, TVA, PROD, CAT, REG]);
    const rows = r.rows.map((x) => ({ ...x, fileName: "export.xlsx" }));
    const [feb, jan, jan25] = monthSummaries(rows);
    expect(feb!.month).toBe("2026-02-01");
    expect(feb!.avgTicket.value).toBe("22.00");
    expect(feb!.revenuePrev.value).toBeNull();
    expect(feb!.growth.status).toBe("missing");
    expect(jan!.revenue.value).toBe("1100.50");
    expect(jan!.revenuePrev.value).toBe("1000.00");
    expect(jan!.growth.value).toBe("10.1");
    expect(jan!.tickets.value).toBeNull();
    expect(jan!.vat.value).toBe("109.60");
    expect(jan!.collected.value).toBe("1210.05");
    expect(jan!.revenue.sources).toEqual(["Export Cashpad importé : export.xlsx"]);
    expect(jan25!.month).toBe("2025-01-01");
    const d = monthDetail(rows, "2026-01-01");
    expect(d.products.map((p) => p.label)).toEqual(["Burger", "Salade"]);
    expect(d.vat.map((v) => v.label)).toEqual(["5,5 %", "10 %"]);
    expect(d.payments[0]!.amount.value).toBe("1000.00");
  });

  it("export HT et export TTC du même mois : jamais comparés ni additionnés", () => {
    const total = (month: string, ht: string | null, ttc: string | null, fileName: string) => ({
      month,
      kind: "total" as const,
      category: "",
      label: "",
      quantity: null,
      amountHt: ht,
      vat: null,
      amountTtc: ttc,
      tickets: null,
      covers: null,
      fileName,
    });
    const [now] = monthSummaries([
      total("2025-01-01", null, "1100.00", "ttc.xlsx"),
      total("2026-01-01", "1000.00", null, "ht.xlsx"),
    ]);
    // 1 000 € HT contre 1 100 € TTC s'affichait « −9,1 % » pour des ventes identiques.
    expect(now!.revenue.value).toBe("1000.00");
    expect(now!.revenuePrev.value).toBeNull();
    expect(now!.growth.value).toBeNull();
    expect(now!.growth.warnings.join(" ")).toContain("importé en TTC");
    expect(now!.revenuePrev.sources).toEqual(["Export Cashpad importé : ttc.xlsx"]);
  });

  it("C19-206 : un mois importé avant sa fin ne se compare pas à un mois entier", () => {
    const total = (month: string, amountHt: string, importedAt: string) => ({
      month,
      kind: "total" as const,
      category: "",
      label: "",
      quantity: null,
      amountHt,
      vat: null,
      amountTtc: null,
      tickets: null,
      covers: null,
      fileName: "x.xlsx",
      importedAt: new Date(importedAt),
    });
    const lastYear = total("2025-12-01", "30000", "2026-01-02T09:00:00Z");
    const [half] = monthSummaries([total("2026-12-01", "15000", "2026-12-15T09:00:00Z"), lastYear]);
    expect(half).toMatchObject({ inProgress: true, revenue: { value: "15000.00" }, growth: { value: null } });
    expect(half!.growth.warnings.join(" ")).toContain("avant sa fin");
    // Déposé le 1er du mois suivant, à 0 h 30 à Paris : le mois est entier.
    const [whole] = monthSummaries([total("2026-12-01", "33000", "2026-12-31T23:30:00Z"), lastYear]);
    expect(whole).toMatchObject({ inProgress: false, growth: { value: "10.0", warnings: [] } });
  });
});
