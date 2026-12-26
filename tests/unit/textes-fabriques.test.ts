import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { pdfText } from "@/lib/business-docs/date-detect";
import { balises, balisesEntieres, balisesSeules, contenuDe, remplacerBalises } from "@/lib/files/balises";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { parseTemperature } from "@/lib/haccp/rules";
import { readMarkupTable } from "@/lib/imports/haccp-history";
import { parsePriceCell, readTable, readXlsxSheets } from "@/lib/imports/price-list";
import { parseFranco, readEquivalence, readPackaging } from "@/lib/imports/supplier-file";
import { parseFacturX, parseInvoiceText } from "@/lib/maintenance/invoice-text";
import { masquerTexte } from "@/lib/monitoring/masquer";
import { relance } from "@/lib/ialtair/relance";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { drawings } from "@/lib/pdf-engine/hidden";
import { toUtf8 } from "@/lib/pdf-engine/office";
import { normalizedWords } from "@/lib/pdf-engine/parse";
import { amountsIn } from "@/lib/pdf-engine/retention";
import { printedOnly } from "@/lib/pdf-engine/printed-cells";
import { fitSheets } from "@/lib/pdf-engine/sheet-fit";
import { verifySignatures } from "@/lib/pdf-engine/signatures";
import { parseToUnicode } from "@/lib/pdf-engine/text-edit";
import { parseFacturXLines } from "@/lib/pennylane/invoice-file";
import { bareEmail } from "@/lib/purchasing/price-list-inbox";
import { paragraphs } from "@/lib/team/contract-trames";
import { detectPeriod } from "@/lib/team/payslip-split";
import { parseTypedHours } from "@/lib/team/planning";
import { readPassText } from "@/lib/team/transport";

/**
 * Textes et fichiers fabriqués pour occuper le serveur sans fin (audit cyber du 24/12/2026, tour 7, C13-030 à C13-032).
 * Seuil large (2 s) : la CI est lente, et les anciennes écritures le dépassaient toutes de très loin sur ces tailles.
 */
const SEUIL_MS = 2_000;
const N = 200_000;
const vite = (f: () => unknown) => {
  const t = performance.now();
  try {
    f();
  } catch (e) {
    if ((e as Error).name === "AssertionError") throw e;
    // Un refus est une bonne réponse : seul le temps compte ici.
  }
  expect(performance.now() - t).toBeLessThan(SEUIL_MS);
};
const viteAttendu = async (f: () => Promise<unknown>) => {
  const t = performance.now();
  await f();
  expect(performance.now() - t).toBeLessThan(SEUIL_MS);
};
const classeur = (feuille: string, partages = "") =>
  zipSync({ "xl/worksheets/sheet1.xml": strToU8(feuille), "xl/sharedStrings.xml": strToU8(partages) });

describe("textes tapés", () => {
  const espaces = `1${" ".repeat(N)}x`;
  it("une adresse e-mail géante est refusée aussitôt", () => {
    vite(() => expect(estAdresseMail(`a@${".".repeat(N)}@`)).toBe(false));
    vite(() => bareEmail("a".repeat(N)));
    expect(estAdresseMail("jean.dupont@exemple.fr")).toBe(true);
    expect(estAdresseMail(`${"a".repeat(196)}@b.fr`)).toBe(false);
    expect(estAdresseMail("jean@exemple")).toBe(false);
  });
  it.each([
    ["prix", () => typedNumber(espaces, "€/h")],
    ["pourcentage", () => typedNumber(espaces, "€%")],
    ["horaires", () => parseTypedHours(`9${" ".repeat(N)}x`)],
    ["température", () => parseTemperature(espaces)],
    ["prix d'un fichier", () => parsePriceCell(espaces)],
    ["conditionnement", () => readPackaging("a 1 ".repeat(N / 4), null, "")],
    ["équivalence", () => readEquivalence(`1${" ".repeat(N)}`, "", "")],
    ["franco", () => parseFranco(`1${" ".repeat(N)}x`)],
    ["message d'erreur d'un écran", () => masquerTexte(`«${" ".repeat(N)}`)],
    ["mots d'un document", () => normalizedWords(`a${".".repeat(N)}b`)],
  ])("%s : réponse immédiate", (_, f) => vite(f));
  it("les saisies normales donnent le même résultat qu'avant", () => {
    expect(typedNumber(" 12€50 ")).toBe("12.50");
    expect(typedNumber("15 € / h", "€/h")).toBe("15");
    expect(parseTypedHours("9h30 - 14h30")).toEqual({ startTime: "09:30", endTime: "14:30" });
    expect(parseTemperature("−18,5 °C")).toBe("-18.5");
    expect(masquerTexte("Client « Jean Dupont » introuvable")).toBe("Client <texte> introuvable");
    expect(normalizedWords("Total... -12,50- fin.")).toEqual(["total", "12,50", "fin"]);
  });
  it("un prix écrit avec un exposant énorme n'est pas développé", () => {
    vite(() => expect(parsePriceCell("1e90000000")).toBeNull());
    expect(parsePriceCell("1,2E-2")).toBe("0.012");
  });
});

describe("fichiers fabriqués", () => {
  it.each([
    ["lignes jamais fermées", "<row>".repeat(N)],
    ["cellules jamais fermées", `<row>${"<c>".repeat(N)}</row>`],
    ["balises coupées", "<row".repeat(N)],
    ["numéro de ligne géant", '<row r="2000000000"><c r="A1"><v>1</v></c></row>'],
    ["colonne géante", '<row r="1"><c r="ZZZZZZ1"><v>1</v></c></row>'],
    ["caractère inexistant", '<row r="1"><c t="inlineStr"><is><t>&#x7fffffff;</t></is></c></row>'],
  ])("Excel, %s", (_, feuille) => vite(() => readXlsxSheets(classeur(feuille))));
  it("Excel, colonne hors limite ignorée et nombre à exposant laissé tel quel", () => {
    const f = '<row r="2"><c r="A2"><v>1e90000000</v></c><c r="ZZZZZZ2"><v>9</v></c></row>';
    expect(readXlsxSheets(classeur(f), { typed: true })[0]!.rows).toEqual([[], ["1e90000000"]]);
  });
  it("CSV fait de lignes vides, page HTML et facture électronique tronquées", () => {
    vite(() => readTable("a.csv", strToU8(`${"\n".repeat(N)}x`)));
    vite(() => readMarkupTable(`<table><tr><td>${"<".repeat(N)}`));
    vite(() => parseFacturX(`CrossIndustryInvoice${"<a:SellerTradeParty>".repeat(N / 10)}`));
    vite(() => parseFacturXLines(`CrossIndustryInvoice${"<a:IncludedSupplyChainTradeLineItem>".repeat(N / 10)}`));
    vite(() => parseInvoiceText(`total${"\n".repeat(N)}x`));
    vite(() => parseInvoiceText("Total HT\n".repeat(N)));
    vite(() => parseInvoiceText("TVA 20 % 1 000,00 ".repeat(N / 10)));
  });
  it("trame Word, police et flux de PDF", () => {
    vite(() => paragraphs("<w:p>".repeat(N)));
    vite(() => paragraphs(`<w:p>${"<w:r>".repeat(N)}</w:p>`));
    vite(() => paragraphs(`<w:p><w:r>${"<w:t>".repeat(N)}</w:r></w:p>`));
    vite(() => parseToUnicode("beginbfchar".repeat(N / 10)));
    vite(() => parseToUnicode(`beginbfrange${"<0><0>[".repeat(N / 10)}endbfrange`));
    vite(() => pdfText(strToU8(`%PDF-1.4\nstream\nBT ${"(".repeat(N)} ET endstream`)));
  });
  it("PDF : le contenu décompressé est plafonné", () => {
    const tete = strToU8("%PDF-1.4\n<</Filter/FlateDecode>>\nstream\n");
    const lisible = deflateSync(Buffer.from("BT (Bonjour) Tj (a\\) b) Tj ET"));
    const bombe = deflateSync(Buffer.alloc(60_000_000, 32));
    const pdf = (flux: Uint8Array) => Buffer.concat([tete, flux, strToU8("\nendstream")]);
    expect(pdfText(pdf(lisible))).toBe("Bonjoura) b");
    vite(() => expect(pdfText(pdf(bombe))).toBe(""));
  });
});

describe("tour 15 (C13-056, C13-057)", () => {
  it("une question répétée à l'assistant ne bloque pas le serveur", () => {
    vite(() => expect(relance(`montre${" moi les".repeat(30)} x`, ["ca"])).toBeNull());
    for (const mots of ["et ", "non de ", "je voulais dire ", "le la ", "c est ", "explique "])
      vite(() => relance(`${mots.repeat(500 / mots.length)}x`, ["ca", "haccp", "equipe_jour"]));
    expect(relance("montre moi les", ["ca"])).toEqual({ genre: "meme" });
    expect(relance("et donne les moi", ["ca"])).toEqual({ genre: "meme" });
  });

  const fiches = (n: number, feuille: string, dessin = "") => {
    const lien = (id: string, type: string, vers: string) =>
      `<Relationship Id="${id}" Type="x/${type}" Target="${vers}"/>`;
    return zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook><sheets>${'<sheet name="A" r:id="r1"/>'.repeat(n)}</sheets><calcPr/></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(lien("r1", "worksheet", "worksheets/s.xml")),
      "xl/worksheets/s.xml": strToU8(feuille),
      "xl/worksheets/_rels/s.xml.rels": strToU8(lien("d", "drawing", "../drawings/d.xml")),
      "xl/drawings/d.xml": strToU8(dessin),
    });
  };
  const debut = "<worksheet><sheetData/>";
  const M = 60_000;
  it.each([
    ["colonnes jamais fermées", fiches(1, debut + "<col ".repeat(M))],
    ["cellules jamais fermées", fiches(1, debut + "<c ".repeat(M))],
    ["lignes jamais fermées", fiches(1, debut + '<row r="1">'.repeat(M))],
    ["mises en page jamais fermées", fiches(1, debut + "<pageSetup ".repeat(M))],
    ["dessins jamais fermés", fiches(1, `${debut}</worksheet>`, "<oneCellAnchor>".repeat(M))],
    [
      "colonnes et dessins par milliers",
      fiches(
        1,
        `${debut}${'<col min="1" max="2" width="9"/>'.repeat(M)}</worksheet>`,
        "<oneCellAnchor><from><col>3</col></from></oneCellAnchor>".repeat(M),
      ),
    ],
    [
      "mille feuilles qui sont la même",
      fiches(900, `${debut}${'<row r="1"><c r="A1"><v>1</v></c></row>'.repeat(M)}</worksheet>`),
    ],
  ])("classeur à mettre en page : %s", (_nom, livre) => viteAttendu(() => fitSheets(livre)));
});

describe("tour 15 (C13-061) : textes et contenus lus dans un fichier", () => {
  const N = 200_000;
  it.each<[string, () => unknown]>([
    ["montants jamais finis", () => amountsIn(`1${".234".repeat(N)}`)],
    ["images jamais commencées", () => drawings("BI ".repeat(N * 5))],
    ["période suivie de blancs", () => detectPeriod(`période${" ".repeat(N)}x`)],
    ["attestation de transport très longue", () => readPassText(`mois${" 234".repeat(N)}`)],
    ["titre jamais fermé", () => readMarkupTable("<title ".repeat(N))],
    ["page web aux en-têtes jamais fermés", () => toUtf8("a.html", Buffer.from(`é${"<meta ".repeat(N)}`, "latin1"))],
  ])("%s", (_nom, lire) => vite(lire));

  it("signature remplie de zéros", async () => {
    const zeros = `${"0".repeat(N * 2)}f`;
    const tete = "%PDF-1.7 /ByteRange [0 60 ";
    const debut = `${tete}${60 + zeros.length} 1]`.padEnd(60);
    const t = performance.now();
    const r = await verifySignatures(Buffer.from(`${debut}${zeros} `, "latin1"));
    expect(performance.now() - t).toBeLessThan(SEUIL_MS);
    expect(JSON.stringify(r)).toContain('"signatureOk":null');
  });
  it("les montants se lisent comme avant", () => {
    expect(amountsIn("Total 1 234,50 € dont 12.345.678,90 puis 1234,56 et 3,5 et 12,345 et 7,10,20")).toEqual([
      "1234,50",
      "12.345.678,90",
      "234,56",
      "7,10",
    ]);
  });
  it("une image posée dans la page est toujours vue", () => {
    expect(drawings("q BI /W 1 /H 1 ID x EI Q").inlineImage).toBe(true);
    expect(drawings("BI /W 1 BI /H 1\nID x").inlineImage).toBe(true);
    expect(drawings("(BI) Tj ID x").inlineImage).toBe(false);
    expect(drawings(`BI ${"x".repeat(3000)} ID x`).inlineImage).toBe(false);
  });
  it("période et attestation se lisent comme avant", () => {
    expect(detectPeriod("Période du 01/11/2026 au 30/11/2026")).toBe("2026-11");
    expect(readPassText("Navigo mois 90,80 € du 01/12/2026 au 31/12/2026").amount).toBe("90.80");
  });
});

describe("facture vérifiée par AltairPDF (C13-067)", () => {
  const lignes = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join("\n");
  it.each([
    ["une ligne de milliers de nombres", () => `article ${lignes(8_000, (i) => `${i},37`).replaceAll("\n", " ")}`],
    ["un tableau de TVA sans fin", () => `Taux  Base  TVA\n${lignes(20_000, (i) => `20 % ${i},17 ${i},13`)}`],
    ["des titres de totaux sans montant", () => lignes(40_000, () => "Total HT  Total TTC\n\n")],
    ["des remises après des articles", () => lignes(8_000, (i) => `Tomates 2 3,00 6,0${i % 10}\nremise 5 %`)],
  ])("%s", (_nom, texte) => vite(() => checkFinancialText(texte())));
});

describe("lecture des balises", () => {
  it("contenu, balise vide, espace de noms, nom voisin", () => {
    const x = '<row r="1"><c r="A1"/><c r="B1"><v>2</v></c></row><rowx/><row r="2"/>';
    expect([...balises(x, "row")].map((b) => [b.attributs, b.contenu])).toEqual([
      [' r="1"', '<c r="A1"/><c r="B1"><v>2</v></c>'],
      [' r="2"', null],
    ]);
    expect(contenuDe("<ram:ID>7</ram:ID>", "ID", true)).toBe("7");
    expect(contenuDe("<ID/><ID>8</ID>", "ID")).toBe("8");
    expect(contenuDe("<ID>9", "ID")).toBeNull();
    expect([...balisesSeules('<sheet name="a"/><sheets><sheet name="b">', "sheet")]).toEqual([
      ' name="a"/',
      ' name="b"',
    ]);
  });
  it("remplacement sur place, sans toucher au reste", () => {
    const x = "a<w:p/><w:p>1</w:p>b<w:pPr>2</w:pPr><w:p x>3</w:p>c";
    expect(remplacerBalises(x, "w:p", (_b, o, f) => `${o}*${f}`)).toBe(
      "a<w:p/><w:p>*</w:p>b<w:pPr>2</w:pPr><w:p x>*</w:p>c",
    );
    expect(balisesEntieres(x, "w:p")).toEqual(["<w:p>1</w:p>", "<w:p x>3</w:p>"]);
  });
});

describe("classeur à imprimer (C13-077)", () => {
  const classeur = (feuilles: string, zones: string, cellules: string) =>
    zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook><sheets>${feuilles}</sheets><definedNames>${zones}</definedNames></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1">${cellules}</row></sheetData></worksheet>`),
    });
  const zone = (i: number) => `<definedName name="_xlnm.Print_Area" localSheetId="${i}">S!$ZZ$1</definedName>`;
  it("des feuilles qui désignent la même partie ne la font relire qu'une fois", async () => {
    const n = 200;
    const livre = classeur(
      '<sheet name="S" sheetId="1" r:id="r1"/>'.repeat(n),
      Array.from({ length: n }, (_, i) => zone(i)).join(""),
      '<c r="ZZ1"><v>1</v></c>'.repeat(100_000),
    );
    await viteAttendu(() => printedOnly(livre));
  });
  it("une cellule hors de la zone d'impression reste retirée", async () => {
    const livre = classeur(
      '<sheet name="S" sheetId="1" r:id="r1"/>',
      zone(0),
      '<c r="A1"><v>1</v></c><c r="ZZ1"><v>2</v></c>',
    );
    expect(await printedOnly(livre)).toMatchObject({ sheets: [], cells: true });
  });
});

describe("règle", () => {
  it("la forme d'une adresse e-mail se vérifie par estAdresseMail, jamais par une expression recopiée", () => {
    const fautes: string[] = [];
    const lire = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) lire(p);
        else if (/\.tsx?$/.test(n) && !p.endsWith("format/adresse-mail.ts"))
          if (readFileSync(p, "utf8").includes("/^[^\\s@]+@[^\\s@]+")) fautes.push(p);
      }
    };
    lire("src");
    expect(fautes).toEqual([]);
  });
});
