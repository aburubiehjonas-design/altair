import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { pdfText } from "@/lib/business-docs/date-detect";
import { balises, balisesEntieres, balisesSeules, contenuDe, remplacerBalises } from "@/lib/files/balises";
import { pdfLibCanLoad } from "@/lib/files/pdf-sandbox";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { parseTemperature } from "@/lib/haccp/rules";
import { readMarkupTable } from "@/lib/imports/haccp-history";
import { parsePriceCell, readTable, readXlsxSheets } from "@/lib/imports/price-list";
import { parseFranco, readEquivalence, readPackaging } from "@/lib/imports/supplier-file";
import { parseFacturX, parseInvoiceText } from "@/lib/maintenance/invoice-text";
import { masquerTexte } from "@/lib/monitoring/masquer";
import { normalizedWords } from "@/lib/pdf-engine/parse";
import { parseToUnicode } from "@/lib/pdf-engine/text-edit";
import { parseFacturXLines } from "@/lib/pennylane/invoice-file";
import { bareEmail } from "@/lib/purchasing/price-list-inbox";
import { paragraphs } from "@/lib/team/contract-trames";
import { parseTypedHours } from "@/lib/team/planning";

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
  });
  it("trame Word, police et flux de PDF", () => {
    vite(() => paragraphs("<w:p>".repeat(N)));
    vite(() => paragraphs(`<w:p>${"<w:r>".repeat(N)}</w:p>`));
    vite(() => paragraphs(`<w:p><w:r>${"<w:t>".repeat(N)}</w:r></w:p>`));
    vite(() => parseToUnicode("beginbfchar".repeat(N / 10)));
    vite(() => parseToUnicode(`beginbfrange${"<0><0>[".repeat(N / 10)}endbfrange`));
    vite(() => pdfLibCanLoad(strToU8(` obj${"stream\n".repeat(N)}`)));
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
