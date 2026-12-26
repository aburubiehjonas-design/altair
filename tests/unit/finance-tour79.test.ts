import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/bank/statement";
import { montantsDuFichier } from "@/lib/format/milliers";
import { parseDate } from "@/lib/imports/sales-csv";
import { parseSalesImport } from "@/lib/imports/sales-format";
import { convertWithMapping } from "@/lib/imports/sales-mapping";

const lire = (montants: string[]) => montants.map(montantsDuFichier(montants));
const ventes = (montants: string[], sep = ";") =>
  parseSalesImport(
    ["date", "reference", "montant_ttc", "taux_tva"].join(sep) +
      "\n" +
      montants.map((m, i) => [`02/11/2026`, `T${i}`, `"${m}"`, "10"].join(sep)).join("\n"),
  );

describe("C19-242 : « 1.250 » vaut mille deux cent cinquante euros quand le fichier le dit", () => {
  it("les autres montants tranchent", () => {
    expect(lire(["1.250", "45,30"])).toEqual(["1250", "45,30"]);
    expect(lire(["1,250", "45.30"])).toEqual(["1250", "45.30"]);
    expect(lire(["-1.250 €", "45,30 €"])).toEqual(["-1250 €", "45,30 €"]);
    // Le point sépare déjà les centimes : trois décimales restent trois décimales.
    expect(lire(["1.250", "45.30"])).toEqual(["1.250", "45.30"]);
    expect(lire(["1.234.567", "12"])).toEqual(["1234567", "12"]);
    expect(lire(["0.500", "1.250"])).toEqual(["0.500", "1.250"]);
  });

  it("C19-245 : un fichier entièrement écrit ainsi ne prouve rien, il est refusé et une ligne réécrite suffit", () => {
    const jours = ["1.250", "2.340", "1.980", "3.105"];
    const message = "(une seule ligne corrigée suffit pour tout le fichier)";
    expect(() => lire(jours)).toThrow(`montant ambigu « 1.250 » : écrivez « 1250,00 » ou « 1.25 » ${message}`);
    expect(() => lire(["3,105", "1,250", "2,340"])).toThrow("écrivez « 3105.00 » ou « 3,1050 »");
    // Une dépense garde son signe dans le conseil.
    for (const m of ["-1.250", "1.250-", "−1.250 €", "(1.250)"])
      expect(() => lire([m])).toThrow("écrivez « -1250,00 » ou « -1.25 »");
    const v = ventes(jours);
    expect(v.rows).toEqual([]);
    expect(v.errors.map((e) => e.line)).toEqual([2, 3, 4, 5]);
    expect(ventes(["1250,00", ...jours.slice(1)]).totals.ttc).toBe("8675.00");
    // Un logiciel qui écrit vraiment trois décimales : la même ligne réécrite le dit.
    expect(ventes(["1.25", ...jours.slice(1, 3)]).totals.ttc).toBe("5.57");
    expect(ventes(["0.500", "1.250", "2.340"]).totals.ttc).toBe("4.09");
  });

  it("C19-245 : relevé bancaire sans aucun centime", () => {
    const releve = (montants: string[]) =>
      parseStatement("r.csv", "Date;Libellé;Montant\n" + montants.map((m) => `02/11/2026;VIR;${m}`).join("\n"));
    const r = releve(["1.250", "2.340", "1.980", "-3.105"]);
    expect(r.rows).toEqual([]);
    expect(r.errors).toHaveLength(4);
    expect(releve(["1250,00", "2.340", "-3.105"]).rows.map((x) => x.amount)).toEqual([
      "1250.0000",
      "2340.0000",
      "-3105.0000",
    ]);
  });

  it("sans indice, le montant est refusé avec la bonne écriture à donner", () => {
    expect(() => lire(["1.250", "850"])).toThrow("montant ambigu « 1.250 » : écrivez « 1250,00 » ou « 1.25 »");
    expect(() => lire(["1.250", "45,30", "12.50"])).toThrow("ambigu");
  });

  it("ventes : le total suit", () => {
    expect(ventes(["1.250", "45,30"]).totals.ttc).toBe("1295.30");
    expect(ventes(["1,250", "45.30"], ",").totals.ttc).toBe("1295.30");
    const r = ventes(["1.250", "850"]);
    expect(r.rows).toEqual([]);
    expect(r.errors[0]).toMatchObject({ line: 2, column: "montant_ttc" });
  });

  it("ventes d'une autre caisse, prix unitaire : la remise garde ses milliers et la quantité ses décimales", () => {
    const { content, errors } = convertWithMapping(
      'Jour,Ticket,PU,Qte,Remise\n02/11/2026,T1,"1,250",2,"1,100"\n02/11/2026,T2,45.30,1.500,0.00\n',
      {
        columns: { date: "Jour", reference: "Ticket", montant_ttc: "PU", quantite: "Qte", remise_ttc: "Remise" },
        amountMode: "unit_price",
        fixedVatRate: "10",
      },
    );
    expect(errors).toEqual([]);
    const r = parseSalesImport(content, { format: "v2", mappedExport: true });
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.amountTtc, x.quantity, x.discountTtc])).toEqual([
      ["2500.00", "2.000", "1100.00"],
      ["67.95", "1.500", "0.00"],
    ]);
  });

  it("relevé bancaire : débit, crédit et solde", () => {
    const r = parseStatement(
      "releve.csv",
      "Date;Libellé;Débit;Crédit;Solde\n02/11/2026;LOYER;1.250;;3.000\n03/11/2026;CB;;45,30;3.045,30\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.amount, x.balanceAfter])).toEqual([
      ["-1250.0000", "3000.0000"],
      ["45.3000", "3045.3000"],
    ]);
  });
});

describe("C19-243 : écritures de dates et de montants des caisses et des banques", () => {
  it.each(["2026-11-02", "2026/11/02", "02/11/2026", "2/11/2026", "02/11/26", "02.11.2026", "02-11-2026"])("%s", (d) =>
    expect(parseDate(d)).toBe("2026-11-02"),
  );
  it.each(["31/02/2026", "02/11/202", "02/11-2026", "11/2026", "Total"])("%s est refusé", (d) =>
    expect(() => parseDate(d)).toThrow("date"),
  );
  it("« 12,50 EUR » se lit dans les ventes", () => expect(ventes(["12,50 EUR", "3 €"]).totals.ttc).toBe("15.50"));
  it("un relevé dont la date porte l'heure se lit", () => {
    const r = parseStatement("r.csv", "Date;Libellé;Montant\n02/11/2026 12:31;CB;-12,50\n2026/11/03;VIR;8,00\n");
    expect(r.rows.map((x) => x.bookingDate)).toEqual(["2026-11-02", "2026-11-03"]);
  });
});
