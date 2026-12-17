import { describe, expect, it } from "vitest";
import { parseSalesCsv, SALES_TEMPLATE_EXAMPLE } from "@/lib/imports/sales-csv";
import { canonicalHeaders } from "@/lib/imports/sales-csv-v2";
import { detectSalesFormat } from "@/lib/imports/sales-format";

describe("Import CSV des ventes", () => {
  it("accepte le gabarit officiel ALTAIR", () => {
    const r = parseSalesCsv(SALES_TEMPLATE_EXAMPLE, { today: "2026-11-27" });
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.totals).toEqual({ ht: "51.36", ttc: "57.50", vat: "6.14", rows: 2 });
    expect(r.rows[1]!.covers).toBeNull();
  });
  it("gère virgule, date française, BOM, alias d'en-têtes et séparateur virgule", () => {
    const csv = '﻿Date,Ticket,Famille,TTC,TVA,Couverts\n02/11/2026,A1,Plat,"1 234,50",10 %,3\n';
    const r = parseSalesCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({
      businessDate: "2026-11-02",
      amountTtc: "1234.50",
      amountHt: "1122.27",
      covers: 3,
    });
  });
  it("rejette tout le fichier si une ligne est invalide, avec numéro de ligne", () => {
    const csv = "date;reference;montant_ttc;taux_tva\n2026-11-02;A;10;10\n2026-13-02;B;abc;7\n";
    const r = parseSalesCsv(csv);
    expect(r.rows).toEqual([]);
    expect(r.errors.map((e) => [e.line, e.column])).toEqual([
      [3, "date"],
      [3, "taux_tva"],
      [3, "montant_ttc"],
    ]);
  });
  it("détecte les colonnes obligatoires absentes", () => {
    const r = parseSalesCsv("date;montant\n2026-11-01;10\n");
    expect(r.errors.some((e) => e.column === "reference")).toBe(true);
    expect(r.errors.some((e) => e.column === "taux_tva")).toBe(true);
  });
  it("détecte les doublons internes au fichier", () => {
    const r = parseSalesCsv("date;reference;montant_ttc;taux_tva\n2026-11-02;A;10;10\n2026-11-02;A;10;10\n");
    expect(r.errors[0]!.message).toMatch(/double/);
  });
  it("contrôle la cohérence HT/TTC déclarée", () => {
    const ko = parseSalesCsv("date;reference;montant_ttc;taux_tva;montant_ht\n2026-11-02;A;11;10;9\n");
    expect(ko.errors[0]!.message).toMatch(/incohérence/);
    const tolerance = parseSalesCsv("date;reference;montant_ttc;taux_tva;montant_ht\n2026-11-02;A;3.99;5.5;3.79\n");
    expect(tolerance.errors).toEqual([]);
    expect(tolerance.rows[0]).toMatchObject({ amountHt: "3.79", vatAmount: "0.20", amountTtc: "3.99" });
  });
  it("refuse les dates futures et les couverts invalides", () => {
    const r = parseSalesCsv("date;reference;montant_ttc;taux_tva;couverts\n2030-01-01;A;10;10;-1\n", {
      today: "2026-11-27",
    });
    expect(r.errors.map((e) => e.column)).toEqual(["date", "couverts"]);
  });
  it("refuse un fichier vide", () => {
    expect(parseSalesCsv("date;reference;montant_ttc;taux_tva\n").errors[0]!.message).toMatch(/aucune ligne/);
  });
  it("produit une empreinte stable pour la détection des doubles imports", () => {
    expect(parseSalesCsv(SALES_TEMPLATE_EXAMPLE).fileSha256).toBe(parseSalesCsv(SALES_TEMPLATE_EXAMPLE).fileSha256);
  });
  it("détection automatique : le gabarit v1 et les alias historiques restent au format v1", () => {
    expect(detectSalesFormat(canonicalHeaders(SALES_TEMPLATE_EXAMPLE))).toBe("v1");
    expect(detectSalesFormat(canonicalHeaders("Date,Ticket,Famille,TTC,TVA,Couverts\n"))).toBe("v1");
  });
});
