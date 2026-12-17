import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_IMPORT_ROWS, SALES_TEMPLATE_EXAMPLE, parseSalesCsv, v1RowHash } from "@/lib/imports/sales-csv";
import {
  SALES_V2_COLUMNS,
  SALES_V2_TEMPLATE_EXAMPLE,
  parseChannel,
  parseClockTime,
  parseSalesCsvV2,
} from "@/lib/imports/sales-csv-v2";
import { canonicalHeaders } from "@/lib/imports/sales-csv-v2";
import { detectSalesFormat, parseSalesImport } from "@/lib/imports/sales-format";

const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
const H = "type_ligne;date;reference;categorie;produit;montant_ttc;taux_tva;couverts;mode_paiement";
const csv = (...rows: string[]) => [H, ...rows].join("\n");
const parse = (content: string) => parseSalesCsvV2(content, { today: "2026-11-29" });

describe("Format ALTAIR v2 : gabarit, documentation, fixture", () => {
  it("le modèle v2 téléchargeable passe sans erreur ni avertissement", () => {
    const r = parse(SALES_V2_TEMPLATE_EXAMPLE);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.rows).toHaveLength(4);
    expect(r.payments.map((p) => [p.method, p.amountTtc])).toEqual([
      ["CB", "30.00"],
      ["Espèces", "9.00"],
    ]);
    expect(r.totals).toEqual({ ht: "47.87", ttc: "53.50", vat: "5.63", rows: 4 });
  });

  it("chaque colonne du modèle est documentée (et réciproquement)", () => {
    const header = SALES_V2_TEMPLATE_EXAMPLE.split("\n")[0]!.split(";");
    expect(SALES_V2_COLUMNS.map((c) => c.name).sort()).toEqual([...header].sort());
    for (const c of SALES_V2_COLUMNS) expect(c.description.length).toBeGreaterThan(10);
  });

  it("fixture : couverts par ticket, remises, offerts, heures, canaux, paiements", () => {
    const r = parse(FIXTURE);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.ticketRef, x.covers])).toEqual([
      ["T-100", 2],
      ["T-100", 0],
      ["T-100", 0],
      ["T-101", 1],
      ["T-102", null],
      ["T-103", 1],
    ]);
    expect(r.rows[1]).toMatchObject({
      discountTtc: "2.00",
      compTtc: "0.00",
      quantity: "2.000",
      soldTime: "12:31:00",
      channel: "sur_place",
      serverName: "Julie",
      tableLabel: "12",
      lineRef: "2",
      formatVersion: 2,
    });
    expect(r.rows[2]).toMatchObject({ amountTtc: "0.00", compTtc: "6.50" });
    // Cellule vide de remise : 0,00 (colonne présente) ; service vide : null.
    expect(r.rows[3]).toMatchObject({ discountTtc: "0.00", compTtc: "0.00", service: null, channel: "emporter" });
    // Ticket avec lignes de paiement : mode des articles ignoré.
    expect(r.rows.slice(0, 3).every((x) => x.paymentMethod === null)).toBe(true);
    expect(r.totals.ttc).toBe("77.50");
    expect(r.enrichedColumns).toEqual(
      expect.arrayContaining(["heure", "canal", "remise_ttc", "offert_ttc", "type_ligne"]),
    );
  });
});

describe("Format ALTAIR v2 : validations ligne à ligne", () => {
  it("date avec heure ; conflit avec la colonne heure", () => {
    const ok = parse("date;reference;montant_ttc;taux_tva\n2026-11-02 12:31;T1;10;10\n02/11/2026 19h05;T2;10;10\n");
    expect(ok.errors).toEqual([]);
    expect(ok.rows.map((x) => [x.businessDate, x.soldTime])).toEqual([
      ["2026-11-02", "12:31:00"],
      ["2026-11-02", "19:05:00"],
    ]);
    const ko = parse("date;heure;reference;montant_ttc;taux_tva\n2026-11-02 12:31;13:00;T1;10;10\n");
    expect(ko.errors).toEqual([expect.objectContaining({ line: 2, column: "heure" })]);
  });

  it("formats d'heure", () => {
    expect(parseClockTime("9:05")).toBe("09:05:00");
    expect(parseClockTime("12h30")).toBe("12:30:00");
    expect(parseClockTime("23:59:59")).toBe("23:59:59");
    for (const bad of ["24:00", "12:60", "midi", "1230", "12:3"]) expect(() => parseClockTime(bad)).toThrow();
    const r = parse("date;heure;reference;montant_ttc;taux_tva\n2026-11-02;24:00;T1;10;10\n");
    expect(r.errors[0]).toMatchObject({ line: 2, column: "heure" });
  });

  it("canal : alias normalisés, valeur inconnue refusée avec la liste", () => {
    expect(
      ["Sur place", "SP", "salle", "À emporter", "take away", "Delivery", "Click & Collect", "autre"].map(parseChannel),
    ).toEqual(["sur_place", "sur_place", "sur_place", "emporter", "emporter", "livraison", "click_collect", "autre"]);
    const r = parse("date;canal;reference;montant_ttc;taux_tva\n2026-11-02;drive;T1;10;10\n");
    expect(r.errors[0]).toMatchObject({ line: 2, column: "canal" });
    expect(r.errors[0]!.message).toMatch(/sur place, à emporter, livraison/);
  });

  it("remise ou offert négatif refusé", () => {
    const r = parse(
      "date;reference;montant_ttc;taux_tva;remise_ttc;offert_ttc\n2026-11-02;T1;10;10;-1;0\n2026-11-02;T2;10;10;0;-2,50\n",
    );
    expect(r.errors.map((e) => [e.line, e.column])).toEqual([
      [2, "remise_ttc"],
      [3, "offert_ttc"],
    ]);
  });

  it("quantité : 3 décimales acceptées, 4 refusées, 0 refusé, signe opposé signalé", () => {
    const ok = parse(
      "date;reference;produit;quantite;montant_ttc;taux_tva\n2026-11-02;T1;Vin;0,125;10;20\n2026-11-02;T2;Vin;-1;10;20\n",
    );
    expect(ok.errors).toEqual([]);
    expect(ok.rows[0]!.quantity).toBe("0.125");
    expect(ok.warnings).toEqual([expect.objectContaining({ line: 3, column: "quantite" })]);
    const ko = parse(
      "date;reference;quantite;montant_ttc;taux_tva\n2026-11-02;T1;0,1255;10;20\n2026-11-02;T2;0;10;20\n",
    );
    expect(ko.errors.map((e) => [e.line, e.column])).toEqual([
      [2, "quantite"],
      [3, "quantite"],
    ]);
  });

  it("couverts par ticket : conflit refusé ; première ligne seule, 0 ensuite ; null sans valeur", () => {
    const ko = parse(csv("article;2026-11-02;T1;Cuisine;Plat;20;10;2;", "article;2026-11-02;T1;Boissons;Vin;5;20;3;"));
    expect(ko.errors).toEqual([expect.objectContaining({ line: 3, column: "couverts" })]);
    const ok = parse(
      csv(
        "article;2026-11-02;T1;Cuisine;Plat;20;10;;",
        "article;2026-11-02;T1;Boissons;Vin;5;20;2;",
        "article;2026-11-02;T2;Cuisine;Plat;20;10;;",
      ),
    );
    expect(ok.errors).toEqual([]);
    expect(ok.rows.map((x) => x.covers)).toEqual([2, 0, null]);
  });

  it("paiements : somme ≠ ticket refusée sur la première ligne de paiement, avec les lignes du ticket", () => {
    const r = parse(
      csv(
        "article;2026-11-02;T1;Cuisine;Plat;45,50;10;;",
        "paiement;2026-11-02;T1;;;40,00;;;CB",
        "paiement;2026-11-02;T1;;;5,00;;;Espèces",
      ),
    );
    expect(r.errors).toEqual([
      { line: 3, column: "montant_ttc", message: "paiements 45,00 € ≠ total du ticket 45,50 € (lignes 2 à 4)" },
    ]);
    expect(r.rows).toEqual([]);
  });

  it("article refusé : pas de second message trompeur sur les paiements du même ticket", () => {
    const r = parse(
      csv(
        "article;2026-11-02;T1;Cuisine;Plat;10;10;;",
        "article;2026-11-02;T1;Desserts;Tarte;5;7;;",
        "paiement;2026-11-02;T1;;;15,00;;;CB",
      ),
    );
    expect(r.errors).toEqual([expect.objectContaining({ line: 3, column: "taux_tva" })]);
    const seul = parse(csv("article;2026-11-02;T2;Cuisine;Plat;5;7;;", "paiement;2026-11-02;T2;;;5,00;;;CB"));
    expect(seul.errors).toEqual([expect.objectContaining({ line: 2, column: "taux_tva" })]);
  });

  it("montants avec séparateur de milliers anglais ou français : 1 234,50 € jamais lu 1,23 €", () => {
    const r = parse(
      csv('article;2026-11-02;T1;Cuisine;Plat;"1,234.50";10;;', "article;2026-11-02;T2;Cuisine;Plat;1.234,50;10;;"),
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => x.amountTtc)).toEqual(["1234.50", "1234.50"]);
    expect(parse(csv('article;2026-11-02;T3;Cuisine;Plat;"12,34.50";10;;')).errors[0]).toMatchObject({
      line: 2,
      column: "montant_ttc",
    });
  });

  it("paiements : sans article, taux de TVA, mode absent refusés", () => {
    const r = parse(
      csv(
        "article;2026-11-02;T1;Cuisine;Plat;10;10;;",
        "paiement;2026-11-02;T1;;;10;10;;CB",
        "paiement;2026-11-02;T9;;;10;;;CB",
        "paiement;2026-11-02;T1;;;0;;;",
      ),
    );
    expect(r.errors.map((e) => [e.line, e.column])).toEqual([
      [3, "taux_tva"],
      [4, "reference"],
      [5, "mode_paiement"],
    ]);
  });

  it("paiements : deux CB identiques sur un ticket acceptées (empreintes distinctes)", () => {
    const r = parse(
      csv(
        "article;2026-11-02;T1;Cuisine;Plat;20;10;;",
        "paiement;2026-11-02;T1;;;10;;;CB",
        "paiement;2026-11-02;T1;;;10;;;CB",
      ),
    );
    expect(r.errors).toEqual([]);
    expect(new Set(r.payments.map((p) => p.rowHash)).size).toBe(2);
  });

  it("type de ligne inconnu refusé", () => {
    const r = parse(csv("remboursement;2026-11-02;T1;Cuisine;Plat;20;10;;"));
    expect(r.errors[0]).toMatchObject({ line: 2, column: "type_ligne" });
  });

  it("lignes identiques : refusées sans « ligne », acceptées avec", () => {
    const ko = parse("date;reference;produit;montant_ttc;taux_tva\n2026-11-02;T1;Café;2;10\n2026-11-02;T1;Café;2;10\n");
    expect(ko.errors[0]).toMatchObject({ line: 3 });
    expect(ko.errors[0]!.message).toMatch(/identique à la ligne 2.*quantite.*ligne/);
    const ok = parse(
      "date;reference;ligne;produit;montant_ttc;taux_tva\n2026-11-02;T1;1;Café;2;10\n2026-11-02;T1;2;Café;2;10\n",
    );
    expect(ok.errors).toEqual([]);
  });

  it("sans champ enrichi renseigné, l'empreinte est celle du v1 (doublon détectable entre formats)", () => {
    const v2 = parse(
      "date;reference;categorie;montant_ttc;taux_tva;remise_ttc;heure\n2026-11-02;T-000124;Boissons;12,00;20;;\n",
    );
    const v1 = parseSalesCsv("date;reference;categorie;montant_ttc;taux_tva\n2026-11-02;T-000124;Boissons;12,00;20\n");
    expect(v2.errors).toEqual([]);
    expect(v2.rows[0]!.rowHash).toBe(v1.rows[0]!.rowHash);
    expect(v2.rows[0]!.rowHash).toBe(
      v1RowHash({
        businessDate: "2026-11-02",
        ticketRef: "T-000124",
        category: "Boissons",
        ttc: "12.00",
        rate: "0.2",
        paymentMethod: null,
      }),
    );
    const enriched = parse(
      "date;reference;categorie;montant_ttc;taux_tva;heure\n2026-11-02;T-000124;Boissons;12,00;20;12:00\n",
    );
    expect(enriched.rows[0]!.rowHash).not.toBe(v1.rows[0]!.rowHash);
  });

  it("colonne absente → null ; cellule vide → 0,00 pour remise et offert", () => {
    const absent = parse("date;reference;montant_ttc;taux_tva;heure\n2026-11-02;T1;10;10;\n");
    expect(absent.rows[0]).toMatchObject({
      discountTtc: null,
      compTtc: null,
      soldTime: null,
      product: null,
      quantity: null,
      channel: null,
    });
    const empty = parse("date;reference;montant_ttc;taux_tva;remise_ttc;offert_ttc\n2026-11-02;T1;10;10;;\n");
    expect(empty.rows[0]).toMatchObject({ discountTtc: "0.00", compTtc: "0.00" });
  });

  it("totaux hors paiements ; fichier de paiements seuls refusé", () => {
    const r = parse(csv("article;2026-11-02;T1;Cuisine;Plat;22;10;;", "paiement;2026-11-02;T1;;;22;;;CB"));
    expect(r.totals).toEqual({ ht: "20.00", ttc: "22.00", vat: "2.00", rows: 1 });
    expect(parse(csv("paiement;2026-11-02;T1;;;22;;;CB")).errors.length).toBeGreaterThan(0);
  });

  it("limite de lignes (articles et paiements confondus)", () => {
    const many = [
      "date;reference;heure;montant_ttc;taux_tva",
      ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `2026-11-02;T${i};12:00;1;10`),
    ].join("\n");
    const r = parse(many);
    expect(r.errors[0]!.message).toMatch(/Trop de lignes/);
  });

  it("date future et numéro de ligne sur chaque erreur", () => {
    const r = parse("date;reference;heure;montant_ttc;taux_tva\n2026-12-25;T1;12:00;10;10\n");
    expect(r.errors[0]).toMatchObject({ line: 2, column: "date" });
  });
});

describe("Détection du format", () => {
  it("v1 pour le gabarit v1 et les alias historiques, v2 seulement avec la colonne type_ligne", () => {
    expect(detectSalesFormat(canonicalHeaders(SALES_TEMPLATE_EXAMPLE))).toBe("v1");
    expect(detectSalesFormat(canonicalHeaders("﻿Date,Ticket,Famille,TTC,TVA,Couverts\n"))).toBe("v1");
    expect(detectSalesFormat(canonicalHeaders("date;reference;categorie;montant_ttc;taux_tva;couverts\n"))).toBe("v1");
    expect(detectSalesFormat(canonicalHeaders(SALES_V2_TEMPLATE_EXAMPLE))).toBe("v2");
    expect(detectSalesFormat(canonicalHeaders("Type de ligne;Date;Ticket;TTC;TVA\n"))).toBe("v2");
    // Colonnes courantes qu'un ancien fichier v1 peut porter : restent lues en v1 (revue v0.83).
    expect(detectSalesFormat(canonicalHeaders("Date;Ticket;TTC;TVA;Heure\n"))).toBe("v1");
    expect(
      detectSalesFormat(
        canonicalHeaders("date;reference;article;remise;offert;service;table;vendeur;qte;ligne;montant_ttc;taux_tva\n"),
      ),
    ).toBe("v1");
  });

  it("ancien fichier v1 avec des colonnes homonymes du v2 : sens v1 conservé (couverts additionnés) et avertissement", () => {
    const content =
      "date;reference;montant_ttc;taux_tva;couverts;service\n2026-11-02;T1;10;10;2;Midi\n2026-11-02;T1;5;10;2;Midi\n";
    const auto = parseSalesImport(content);
    const v1 = parseSalesCsv(content);
    expect(auto.format).toBe("v1");
    expect(auto.errors).toEqual([]);
    expect(auto.rows).toEqual(v1.rows);
    expect(auto.rows.map((r) => r.covers)).toEqual([2, 2]);
    expect(auto.warnings[0]!.message).toMatch(/colonnes service ignorées.*choisissez le format ALTAIR v2/);
    const art = parseSalesImport(
      "date;reference;article;montant_ttc;taux_tva;couverts\n2026-11-02;T1;Plat;10;10;2\n2026-11-02;T1;Vin;5;20;1\n",
    );
    expect(art.format).toBe("v1");
    expect(art.errors).toEqual([]);
  });

  it("format forcé v1 : colonnes v2 ignorées, comportement historique", () => {
    const content = "date;reference;montant_ttc;taux_tva;table\n2026-11-02;T1;10;10;12\n";
    const r = parseSalesImport(content, { format: "v1" });
    expect(r.format).toBe("v1");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([expect.objectContaining({ message: "Colonne ignorée : table" })]);
    expect(r.rows[0]).not.toHaveProperty("tableLabel");
    expect(parseSalesImport(content).format).toBe("v1");
    expect(parseSalesImport(content, { format: "v2" }).format).toBe("v2");
  });

  it("détection automatique erronée : avertissement qui propose le v1", () => {
    const r = parseSalesImport(
      "type_ligne;date;reference;montant_ttc;taux_tva;table\n;2026-11-02;T1;10;10;table du fond près de la fenêtre\n",
    );
    expect(r.errors[0]).toMatchObject({ column: "table" });
    expect(r.warnings[0]!.message).toMatch(/choisissez le format ALTAIR v1/);
  });

  it("v1 inchangé : le gabarit v1 donne le même résultat par parseSalesImport et parseSalesCsv", () => {
    const a = parseSalesImport(SALES_TEMPLATE_EXAMPLE, { today: "2026-11-27" });
    const b = parseSalesCsv(SALES_TEMPLATE_EXAMPLE, { today: "2026-11-27" });
    expect(a.format).toBe("v1");
    expect(a.rows).toEqual(b.rows);
    expect(a.totals).toEqual(b.totals);
  });
});
