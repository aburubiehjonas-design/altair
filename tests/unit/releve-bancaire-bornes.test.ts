import { describe, expect, it } from "vitest";
import { isBalanceLine, MAX_STATEMENT_ROWS, parseAmount, parseBankDate, parseStatement } from "@/lib/bank/statement";

/** Lecture d'un relevé, cas limites écrits à la main (audit 360°, chantier 12, tour 160). Données fictives. */
const csv = (...lines: string[]) => parseStatement("releve.csv", lines.join("\n"));
const brief = (r: ReturnType<typeof parseStatement>) =>
  r.rows.map((x) => [x.line, x.bookingDate, x.label, Number(x.amount)]);
const ofx = (body: string, head = "") =>
  parseStatement("releve.ofx", `<OFX><STMTRS>${head}<BANKTRANLIST>${body}</BANKTRANLIST>`);
const op = (date: string, amount: string, name: string, rest = "") =>
  `<STMTTRN>\n<DTPOSTED>${date}\n<TRNAMT>${amount}\n<NAME>${name}\n${rest}</STMTTRN>`;

describe("montants et dates", () => {
  it.each([
    ["1 234,56", 1234.56],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["12,30 €", 12.3],
    ["12,30 EUR", 12.3],
    ["+5,00", 5],
    ["(12,30)", -12.3],
    ["12,30-", -12.3],
    ["−7", -7],
    ["(-4)", -4],
  ])("%s", (raw, value) => {
    expect(Number(parseAmount(raw))).toBe(value);
  });
  it("montant illisible refusé", () => {
    for (const raw of ["", "abc", "1,2,3", "--4", "12a"])
      expect(() => parseAmount(raw), raw).toThrow("montant invalide");
  });
  it.each([
    ["31/12/2026", "2026-12-31"],
    ["1/2/26", "2026-02-01"],
    ["31-12-2026", "2026-12-31"],
    ["31.12.2026 14:05", "2026-12-31"],
    ["31/12/2026 14h05", "2026-12-31"],
    ["31/12/2026 14:05:59", "2026-12-31"],
    ["2026-12-31", "2026-12-31"],
    ["2026/12/31", "2026-12-31"],
    ["20261231120000", "2026-12-31"],
    ["29/02/2028", "2028-02-29"],
  ])("%s", (raw, iso) => {
    expect(parseBankDate(raw)).toBe(iso);
  });
  it("jour qui n'existe pas ou texte refusé", () => {
    for (const raw of ["29/02/2027", "31/04/2026", "01/13/2026", "00/01/2026"])
      expect(() => parseBankDate(raw), raw).toThrow("inexistante");
    for (const raw of ["", "hier", "31/12"]) expect(() => parseBankDate(raw), raw).toThrow("date invalide");
  });
  it("lignes de solde reconnues, vrais paiements gardés", () => {
    expect(["ANCIEN SOLDE", "SOLDE CRÉDITEUR AU 30/11/2026", "Solde au 30/11/2026"].map(isBalanceLine)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["SOLDE DE TOUT COMPTE", "Solde", "Virement solde facture 12"].map(isBalanceLine)).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("relevé CSV", () => {
  it("numéros de ligne du fichier, débit et crédit, lignes vides et de total passées", () => {
    const r = csv(
      "Compte 0001",
      "",
      "Date;Libellé;Débit;Crédit;Solde",
      "02/12/2026;Loyer;1 200,00;;800,00",
      "",
      "01/12/2026;Remise CB;;350,50;2 000,00",
      "03/12/2026;Frais;-2,00;;798,00",
      "03/12/2026;Zéro;0,00;;798,00",
      ";Total;1 202,00;350,50;",
    );
    expect(r.errors).toEqual([]);
    expect(brief(r)).toEqual([
      [4, "2026-12-02", "Loyer", -1200],
      [6, "2026-12-01", "Remise CB", 350.5],
      [7, "2026-12-03", "Frais", -2],
    ]);
    expect(r.rows.map((x) => Number(x.balanceAfter))).toEqual([800, 2000, 798]);
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-12-01", "2026-12-03"]);
  });
  it("sens écrit à part, date de valeur et plusieurs colonnes de libellé", () => {
    const r = csv(
      "Date;Date valeur;Libellé;Référence;Montant;Sens",
      "01/12/2026;02/12/2026;A;R1;10,00;D",
      "01/12/2026;;B;;10,00;Crédit",
      "01/12/2026;;C;;-10,00;débit",
      "01/12/2026;;D;;10,00;-",
      "01/12/2026;;E;;10,00;+",
      "01/12/2026;;;;10,00;",
      "01/12/2026;;G;;10,00;X",
    );
    expect(r.rows.map((x) => [x.label, Number(x.amount)])).toEqual([
      ["A · R1", -10],
      ["B", 10],
      ["C", -10],
      ["D", -10],
      ["E", 10],
      ["(sans libellé)", 10],
    ]);
    expect(r.rows.map((x) => x.valueDate).slice(0, 2)).toEqual(["2026-12-02", null]);
    expect(r.errors).toEqual([{ line: 8, message: "sens « X » inconnu (débit ou crédit attendu)" }]);
  });
  it("autre monnaie, ligne sans montant et en-têtes inconnus : dits avec leur ligne", () => {
    const r = csv(
      "Date;Libellé;Montant;Devise",
      "01/12/2026;A;1,00;EUR",
      "01/12/2026;B;1,00;USD",
      "01/12/2026;C;;EUR",
      "32/12/2026;D;1,00;",
    );
    expect(r.rows).toHaveLength(1);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(csv("Quand;Quoi;Combien", "01/12/2026;A;1").errors[0]).toMatchObject({ line: 1 });
    expect(csv("Date;Montant", "01/12/2026;1").rows).toEqual([]);
    expect(csv("Libellé;Montant", "A;1").rows).toEqual([]);
    expect(csv("Date;Libellé", "01/12/2026;A").rows).toEqual([]);
    expect(csv("Date;Libellé;Crédit", "01/12/2026;A;1").rows).toHaveLength(1);
  });
  it("deux opérations identiques gardent deux empreintes, les mêmes au réimport", () => {
    const lines = ["Date,Libellé,Montant", "01/12/2026,Café,2.00", "01/12/2026,CAFÉ,2.00", "02/12/2026,Café,2.00"];
    const [a, b] = [csv(...lines), csv(...lines, "03/12/2026,Thé,3.00")];
    expect(new Set(a.rows.map((x) => x.rowHash)).size).toBe(3);
    expect(b.rows.slice(0, 3).map((x) => x.rowHash)).toEqual(a.rows.map((x) => x.rowHash));
  });
  it("erreurs listées : 200 au plus ; relevé trop long refusé", () => {
    const head = "Date;Libellé;Montant";
    expect(csv(head, ...Array(250).fill("hier;A;1")).errors).toHaveLength(200);
    const rows = Array(MAX_STATEMENT_ROWS).fill("01/12/2026;A;1");
    expect(csv(head, ...rows).errors).toEqual([]);
    expect(csv(head, ...rows, "01/12/2026;A;1").errors).toEqual([
      { line: MAX_STATEMENT_ROWS + 2, message: "Plus de 20000 lignes : découpez le relevé." },
    ]);
  });
});

describe("relevé CSV : colonnes dans un autre ordre", () => {
  it("montant ou libellé en première colonne, montant vide remplacé par débit et crédit", () => {
    expect(brief(csv("Montant;Date;Libellé", "12,00;01/12/2026;Café", "-3,00;02/12/2026;Thé"))).toEqual([
      [2, "2026-12-01", "Café", 12],
      [3, "2026-12-02", "Thé", -3],
    ]);
    expect(
      brief(csv("Libellé;Date;Montant;Débit;Crédit", "Café;01/12/2026;;4,00;", "Remise;01/12/2026;;;9,00")),
    ).toEqual([
      [2, "2026-12-01", "Café", -4],
      [3, "2026-12-01", "Remise", 9],
    ]);
  });
  it("lignes de solde passées, libellé coupé à 300 caractères, fichier vide sans période", () => {
    const r = csv(
      "Date;Libellé;Montant",
      "01/12/2026;SOLDE CRÉDITEUR AU 30/11/2026;500,00",
      `01/12/2026;${"a".repeat(301)};1,00`,
    );
    expect(r.rows.map((x) => x.label)).toEqual(["a".repeat(300)]);
    const vide = csv("Date;Libellé;Montant", "01/12/2026;Rien;0,00");
    expect([vide.rows, vide.errors, vide.periodFrom, vide.periodTo]).toEqual([[], [], null, null]);
  });
  it("trois opérations identiques gardent trois empreintes", () => {
    const l = "01/12/2026;Café;2,00";
    expect(new Set(csv("Date;Libellé;Montant", l, l, l).rows.map((x) => x.rowHash)).size).toBe(3);
  });
});

describe("relevé OFX", () => {
  it("nom et mémo réunis sans répétition, identifiant de la banque, opération à zéro passée", () => {
    const r = ofx(
      op("20261202", "-12.30", "L&apos;Atelier", "<MEMO>Pain\n<FITID>1\n<DTAVAIL>20261203\n") +
        op("20261201", "5", "Remise", "<MEMO>Remise\n<FITID>2\n") +
        op("20261201", "0", "Rien", "<FITID>3\n") +
        op("20261201", "5", "Autre", "<FITID>2\n"),
    );
    expect(brief(r)).toEqual([
      [1, "2026-12-02", "L'Atelier · Pain", -12.3],
      [2, "2026-12-01", "Remise", 5],
      [4, "2026-12-01", "Autre", 5],
    ]);
    expect(r.rows.map((x) => x.valueDate)).toEqual(["2026-12-03", null, null]);
    expect(new Set(r.rows.map((x) => x.rowHash)).size).toBe(3);
    expect(r.rows[2]!.rowHash).toBe(r.rows[2]!.altHash);
    expect([r.periodFrom, r.periodTo]).toEqual(["2026-12-01", "2026-12-02"]);
  });
  it("solde de la banque : gardé entre la dernière opération et la fin de la période", () => {
    const closing = (asOf: string, end = "") =>
      ofx(
        op("20261202", "1", "A"),
        `${end && `<DTEND>${end}\n`}<LEDGERBAL><BALAMT>10.50\n<DTASOF>${asOf}\n</LEDGERBAL>`,
      ).closing;
    expect(closing("20261202")).toMatchObject({ date: "2026-12-02" });
    expect(closing("20261201")).toBeNull();
    expect(closing("20261203")).toBeNull();
    expect(closing("20261205", "20261205")).toMatchObject({ date: "2026-12-05" });
    expect(closing("20261206", "20261205")).toBeNull();
    expect(closing("20261202", "20261130")).toMatchObject({ date: "2026-12-02" });
    expect(Number(closing("20261202")!.balance)).toBe(10.5);
  });
  it("deux comptes, une autre monnaie ou aucun mouvement : refusé avec le conseil", () => {
    const account = (id: string) => `<STMTRS><ACCTID>${id}\n<BANKTRANLIST>${op("20261201", "1", "A")}</BANKTRANLIST>`;
    const file = (...ids: string[]) => parseStatement("x.qfx", `<OFX>${ids.map(account).join("")}`);
    expect(file("000111", "000111").errors).toEqual([]);
    expect(file("000111", "000222").errors[0]!.message).toContain("2 comptes (…0111, …0222)");
    expect(ofx(op("20261201", "1", "A"), "<CURDEF>USD\n").errors[0]!.message).toContain("Compte en USD");
    expect(ofx("").errors[0]!.message).toContain("Aucune opération");
    expect(ofx(op("hier", "1", "A") + op("20261201", "1", "B")).errors).toEqual([
      { line: 1, message: "opération 1 : date invalide « hier »" },
    ]);
  });
});
