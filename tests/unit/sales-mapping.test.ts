import { describe, expect, it } from "vitest";
import {
  convertWithMapping,
  headerSignature,
  isAltairFormat,
  mappingProblems,
  normalizeVatCell,
  readMapping,
  sniffCsv,
  suggestMapping,
} from "@/lib/imports/sales-mapping";
import { parseCovers } from "@/lib/imports/sales-csv";
import { parseDateTime } from "@/lib/imports/sales-csv-v2";
import { parseSalesImport } from "@/lib/imports/sales-format";

// Export de caisse fictif (aucun format réel de logiciel supposé).
const EXPORT = [
  "Date et heure,N° ticket,Article,Qté,Prix unitaire TTC,Taux TVA,Employé,N° table,Moyen de paiement,Remise",
  '02/11/2026 12:31,A-1,Plat du jour,2,"14,50",10%,Julie,12,CB,',
  '02/11/2026 12:35,A-1,"Vin; verre",2,5,0.2,Julie,12,CB,"2,00"',
  '02/11/2026 19:05,A-2,Burger,1,"14,50",10,Marc,,Espèces,',
].join("\n");

describe("Import assisté d'un export de caisse (v0.102)", () => {
  it("un prix sans colonne Quantité est proposé comme total de ligne ; une quantité vide est signalée (C19-126)", () => {
    const headers = ["Date", "N° ticket", "Prix TTC", "Taux TVA"];
    const m = suggestMapping(headers);
    expect(m.amountMode).toBe("line_total");
    expect(mappingProblems(m, headers)).toEqual([]);
    const noQty = EXPORT.replace("Burger,1,", "Burger,,");
    const c = convertWithMapping(noQty, suggestMapping(sniffCsv(noQty).headers));
    expect(c.warnings.map((w) => w.message)).toContain("1 ligne sans quantité : prix compté une seule fois.");
  });

  it("lit les en-têtes et le séparateur sans interpréter les données", () => {
    const s = sniffCsv(EXPORT);
    expect(s.delimiter).toBe(",");
    expect(s.headers[1]).toBe("N° ticket");
    expect(s.rowCount).toBe(3);
    expect(s.errors).toEqual([]);
  });
  it("reconnaît un fichier déjà au format ALTAIR", () => {
    expect(isAltairFormat(["date", "reference", "montant_ttc", "taux_tva"])).toBe(true);
    expect(isAltairFormat(sniffCsv(EXPORT).headers)).toBe(false);
  });
  it("signature identique quel que soit l'ordre ou la casse des colonnes", () => {
    expect(headerSignature(["Date", "Ticket"])).toBe(headerSignature(["ticket", " date "]));
    expect(headerSignature(["Date", "Ticket"])).not.toBe(headerSignature(["Date", "Commande"]));
  });
  it("propose une association d'après les noms de colonnes, prix unitaire détecté", () => {
    const m = suggestMapping(sniffCsv(EXPORT).headers);
    expect(m.columns).toMatchObject({
      date_heure: "Date et heure",
      reference: "N° ticket",
      produit: "Article",
      quantite: "Qté",
      montant_ttc: "Prix unitaire TTC",
      taux_tva: "Taux TVA",
      serveur: "Employé",
      table: "N° table",
      mode_paiement: "Moyen de paiement",
      remise_ttc: "Remise",
    });
    expect(m.amountMode).toBe("unit_price");
    expect(mappingProblems(m, sniffCsv(EXPORT).headers)).toEqual([]);
  });
  it("taux de TVA : pourcentage, fraction ou « % »", () => {
    expect(normalizeVatCell("10%")).toBe("10");
    expect(normalizeVatCell("0,055")).toBe("5,5");
    expect(normalizeVatCell("20,0")).toBe("20");
    expect(normalizeVatCell("")).toBe("");
  });
  it("convertit en ALTAIR v2 accepté par l'import : prix × quantité, date et heure séparées, colonnes non associées absentes", () => {
    const m = suggestMapping(sniffCsv(EXPORT).headers);
    const c = convertWithMapping(EXPORT, m);
    expect(c.errors).toEqual([]);
    const head = c.content.split("\n")[0]!;
    expect(head).toBe(
      "type_ligne;date;heure;reference;serveur;table;produit;quantite;montant_ttc;taux_tva;remise_ttc;mode_paiement",
    );
    const p = parseSalesImport(c.content, { today: "2026-11-29", format: "v2" });
    expect(p.errors).toEqual([]);
    expect(p.totals.ttc).toBe("53.50"); // 29,00 + 10,00 + 14,50
    expect(p.rows.find((r) => r.product === "Vin; verre")).toMatchObject({
      soldTime: "12:35:00",
      serverName: "Julie",
      tableLabel: "12",
    });
    expect(p.rows.every((r) => r.channel === null || r.channel === undefined)).toBe(true);
  });
  it("conserve deux articles identiques sans référence de ligne dans un export associé", () => {
    const raw =
      "Date;Ticket;Article;Qté;Total TTC;TVA;Pax\n02/11/2026;A-1;Café;1;2,20;10;2\n02/11/2026;A-1;Café;1;2,20;10;2\n";
    const csv = convertWithMapping(raw, suggestMapping(sniffCsv(raw).headers)).content;
    const options = { today: "2026-11-29", format: "v2" } as const;
    const parsed = parseSalesImport(csv, { ...options, mappedExport: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings).toEqual([
      expect.objectContaining({ line: 3, message: expect.stringMatching(/identique.*ligne 2.*conservée/i) }),
    ]);
    expect(parsed.rows.map((r) => [r.quantity, r.lineRef, r.covers])).toEqual([
      ["1.000", null, 2],
      ["1.000", null, 0],
    ]);
    expect(parsed.totals).toMatchObject({ rows: 2, ttc: "4.40" });
    expect(new Set(parsed.rows.map((r) => r.rowHash)).size).toBe(2);
    expect(parsed.rows[0]!.rowHash).toBe(
      parseSalesImport(csv.split("\n").slice(0, 2).join("\n"), options).rows[0]!.rowHash,
    );
    expect(parseSalesImport(csv, options).errors).toEqual([
      expect.objectContaining({ line: 3, message: expect.stringMatching(/ligne en double/) }),
    ]);
  });
  it("refuse de répéter une ligne qui possède une référence explicite", () => {
    const csv =
      "type_ligne;date;reference;ligne;produit;quantite;montant_ttc;taux_tva\narticle;2026-11-02;A-1;L-1;Café;1;2,20;10\narticle;2026-11-02;A-1;L-1;Café;1;2,20;10\n";
    const parsed = parseSalesImport(csv, { today: "2026-11-29", format: "v2", mappedExport: true });
    expect(parsed.errors).toEqual([
      expect.objectContaining({ line: 3, message: expect.stringMatching(/ligne en double/) }),
    ]);
    expect(parsed.rows).toEqual([]);
  });
  it("association incomplète ou taux unique : problèmes nommés, avertissement tracé", () => {
    expect(mappingProblems({ columns: {}, amountMode: "line_total", fixedVatRate: null }, ["a"])).toHaveLength(4);
    const c = convertWithMapping("jour;ticket;total\n2026-11-02;T1;11,00\n", {
      columns: { date: "jour", reference: "ticket", montant_ttc: "total" },
      amountMode: "line_total",
      fixedVatRate: "10",
    });
    expect(c.errors).toEqual([]);
    expect(c.warnings[0]!.message).toMatch(/Taux de TVA unique de 10 %/);
    expect(parseSalesImport(c.content, { today: "2026-11-29", format: "v2" }).errors).toEqual([]);
  });
  it("erreur de date : numéro de ligne du fichier d'origine", () => {
    const c = convertWithMapping("quand;ticket;total;tva\n2026-11-02;T1;11;10\npas une date 12h;T2;5;10\n", {
      columns: { date_heure: "quand", reference: "ticket", montant_ttc: "total", taux_tva: "tva" },
      amountMode: "line_total",
      fixedVatRate: null,
    });
    expect(c.errors[0]).toMatchObject({ line: 3 });
  });
  it("vente après minuit : rattachée à la soirée de la veille, et c'est dit (C19-078)", () => {
    const m = {
      columns: { date_heure: "quand", reference: "ticket", montant_ttc: "total", taux_tva: "tva" },
      amountMode: "line_total" as const,
      fixedVatRate: null,
    };
    const file =
      "quand;ticket;total;tva\n2026-11-30 23:50;T1;11;10\n2026-12-01 00:30;T1;5;10\n2026-12-01 05:00;T2;4;10\n";
    const c = convertWithMapping(file, m);
    expect(c.warnings.map((w) => w.message).join(" ")).toMatch(/1 ligne vendue entre minuit et 5 h rattachée/);
    const rows = parseSalesImport(c.content, { today: "2026-12-02", format: "v2" }).rows;
    expect(rows.map((r) => [r.businessDate, r.soldTime])).toEqual([
      ["2026-11-30", "23:50:00"],
      ["2026-11-30", "00:30:00"],
      ["2026-12-01", "05:00:00"],
    ]);
    // Une colonne « date » choisie à part fait foi : c'est la journée de la caisse.
    const own = convertWithMapping("jour;quand;ticket;total;tva\n2026-12-01;2026-12-01 00:30;T1;5;10\n", {
      ...m,
      columns: { ...m.columns, date: "jour" },
    });
    expect(own.content).toContain("2026-12-01");
    expect(own.warnings).toEqual([]);
  });
  it("horodatage international : ramené à l'heure de Paris, été comme hiver (C19-083)", () => {
    expect(parseDateTime("2026-11-02T11:31:00.000Z")).toEqual({ date: "2026-11-02", time: "12:31:00" });
    expect(parseDateTime("2026-07-02T10:31:05Z")).toEqual({ date: "2026-07-02", time: "12:31:05" });
    expect(parseDateTime("2026-11-30T23:15:00Z")).toEqual({ date: "2026-12-01", time: "00:15:00" });
    expect(parseDateTime("2026-11-02T12:31:00+01:00")).toEqual({ date: "2026-11-02", time: "12:31:00" });
    expect(parseDateTime("2026-11-02T12:31:00+0100")).toEqual({ date: "2026-11-02", time: "12:31:00" });
    expect(parseDateTime("2026-11-02 12:31:00.250")).toEqual({ date: "2026-11-02", time: "12:31:00" });
    expect(parseDateTime("02/11/2026 12h31")).toEqual({ date: "2026-11-02", time: "12:31:00" });
    expect(() => parseDateTime("2026-11-02T12:31:00+99:00")).toThrow(/décalage horaire/);
    expect(() => parseDateTime("2026-11-02T25:31:00Z")).toThrow(/heure inexistante/);
    const c = convertWithMapping("created_at;ticket;total;tva\n2026-11-30T23:15:00.000Z;T1;11;10\n", {
      columns: { date_heure: "created_at", reference: "ticket", montant_ttc: "total", taux_tva: "tva" },
      amountMode: "line_total",
      fixedVatRate: null,
    });
    expect(c.errors).toEqual([]);
    const [row] = parseSalesImport(c.content, { today: "2026-12-02", format: "v2" }).rows;
    expect([row!.businessDate, row!.soldTime]).toEqual(["2026-11-30", "00:15:00"]);
  });
  it("couverts écrits « 2,0 » par un tableur : acceptés ; « 2,5 » ou « -1 » refusés (C19-085)", () => {
    expect(["2", "2,0", "4.00", "0", "10000"].map(parseCovers)).toEqual([2, 2, 4, 0, 10000]);
    expect(["2,5", "-1", "10001", "deux", "1e2"].map(parseCovers)).toEqual([null, null, null, null, null]);
    const head = "date;reference;montant_ttc;taux_tva;couverts\n";
    const v1 = parseSalesImport(`${head}2026-11-02;T1;11,00;10;2,0\n`, { today: "2026-12-02", format: "v1" });
    expect(v1.errors).toEqual([]);
    expect(v1.rows[0]!.covers).toBe(2);
  });
  it("lecture d'un profil enregistré : clés inconnues ignorées", () => {
    expect(readMapping({ columns: { date: "D", pirate: "x" }, amountMode: "autre", fixedVatRate: "33" })).toEqual({
      columns: { date: "D" },
      amountMode: "line_total",
      fixedVatRate: null,
    });
    expect(readMapping(null)).toBeNull();
  });
});
