/**
 * Tour 37 (C13-106) : chaque lecteur de document reçoit des textes démesurés. Un petit PDF peut contenir des centaines de
 * milliers de signes : une expression ou une boucle qui relit tout depuis chaque signe arrête le serveur pour tout le monde.
 * Nouveau lecteur de texte reçu : l'ajouter ici.
 */
import { describe, expect, it } from "vitest";
import { guessDocument } from "@/lib/administratif/read-document";
import { parseStatement } from "@/lib/bank/statement";
import { parseLabelText } from "@/lib/haccp/label-text";
import { datesInText, readMarkupTable } from "@/lib/imports/haccp-history";
import { extractFreeLines } from "@/lib/imports/inventory-file";
import { priceCount, recognizeSupplier } from "@/lib/imports/price-list-text";
import { parsePartnerBookingsCsv } from "@/lib/imports/partner-bookings-csv";
import { parseSalesCsv } from "@/lib/imports/sales-csv";
import { parseFacturX, parseInvoiceText } from "@/lib/maintenance/invoice-text";
import { parseReturns, parseDpaeAr } from "@/lib/integrations/dpae";
import { parseDeliveryNoteText } from "@/lib/ocr/delivery-note-text";
import { hasWordThenDigit } from "@/lib/ocr/tesseract";
import { lineDiff } from "@/lib/pdf-engine/diff";
import { checkFinancialText } from "@/lib/pdf-engine/finance-check";
import { missingAmounts, wordRetention } from "@/lib/pdf-engine/retention";
import {
  cleanHtml as cleanHtmlSteps,
  cleanOpenDocumentXml as cleanOpenDocumentXmlSteps,
  cleanRelationships as cleanRelationshipsSteps,
} from "@/lib/pdf-engine/external-links";
import { linesFromText, parseFacturXLines } from "@/lib/pennylane/invoice-file";
import { readPayslip } from "@/lib/team/payslip-check";
import { detectPeriod, matchPages } from "@/lib/team/payslip-split";
import { readPassText } from "@/lib/team/transport";
import { parseReviewsCsv } from "@/lib/reputation/rules";
import { dUneTraite } from "../aides/d-une-traite";

const cleanHtml = (texte: string) => dUneTraite(cleanHtmlSteps(texte));
const cleanOpenDocumentXml = (texte: string) => dUneTraite(cleanOpenDocumentXmlSteps(texte));
const cleanRelationships = (texte: string) => dUneTraite(cleanRelationshipsSteps(texte));

const LENGTH = 150_000;
const LIMIT_MS = 2_500;
const PRODUCTS = Array.from({ length: 200 }, (_, i) => `Tomate grappe ${i}`);

/** Motifs répétés jusqu'à la longueur voulue, sur une seule ligne ou en milliers de lignes, derrière un début qui les fait lire. */
const PATTERNS = [
  "a",
  "1",
  " ",
  "\n",
  "a\n",
  "1 ",
  "1.",
  "€ ",
  "1 000,00 ",
  "1 000,00\n",
  "12/11/2026 ",
  "12,50 € ",
  "20 % ",
  "total ttc ",
  "total\n",
  "tva 20 % 100,00 20,00 ",
  "cmd ",
  "designation qte ",
  "2 kg x 3 ",
  "Tomate grappe 2 kg 3,50 7,00\n",
  "DLC 12/11/26 lot a1 ",
  "1 85 05 78 006 084 ",
  "DUPONT Jean ",
  "valable jusqu'au ",
];
const STARTS = ["", "Total TTC ", "designation qte prix ", "frais de port ", "abc1 "];

const READERS: Record<string, (text: string) => unknown> = {
  "texte d'un PDF": hasWordThenDigit,
  "bon de livraison": (t) => parseDeliveryNoteText(t, PRODUCTS),
  "facture fournisseur": (t) => linesFromText(t),
  "facture de réparation": parseInvoiceText,
  tarif: priceCount,
  "fournisseur d'un tarif": (t) => recognizeSupplier([{ id: "1", name: "Metro" }], "tarif.pdf", t),
  "document administratif": (t) => guessDocument(t, "document.pdf"),
  "étiquette d'un produit": (t) => parseLabelText(t, "2026-12-25"),
  "bulletin de paie": readPayslip,
  "période d'un bulletin": detectPeriod,
  "salarié d'un bulletin": (t) =>
    matchPages([t], [{ id: "1", firstName: "Jean", lastName: "Dupont", nir: "185057800608491" } as never]),
  inventaire: extractFreeLines,
  "dates d'un registre": (t) => datesInText(t, "2026-12-25"),
  "calculs d'une facture": checkFinancialText,
  "deux PDF comparés": (t) => lineDiff([t], [`${t} b`]),
  "texte conservé": async (t) => [await wordRetention(t, t), await missingAmounts(t, t)],
};

/** Fichiers à balises ou à colonnes : relevés, exports, accusés de réception, factures électroniques, documents Office. */
const FILE_PATTERNS = [
  "a",
  "\n",
  "<",
  "<a ",
  "<a>",
  "<!--",
  "&",
  '"',
  '"a',
  '";"',
  ";\n",
  "12/11/2026;1,00;2,00\n",
  "<tr><td>",
  "<STMTTRN>",
  "<TRNAMT>1",
  "<ram:",
  "<ram:IncludedSupplyChainTradeLineItem>",
  '<Relationship Target="http://a" ',
  "<img src=",
  "url(",
  "@import ",
  "<style>",
];
const FILE_READERS: Record<string, (text: string) => unknown> = {
  "relevé bancaire": (t) => parseStatement("releve.csv", `date;libelle;montant\n${t}`),
  "relevé bancaire OFX": (t) => parseStatement("releve.ofx", `<OFX><STMTTRN>${t}`),
  "export des ventes": (t) => parseSalesCsv(`date;ca ht;ca ttc\n${t}`),
  "export des avis": (t) => parseReviewsCsv(`date;note;avis\n${t}`, "google", "2026-12-25"),
  "export des réservations": (t) => parsePartnerBookingsCsv(`date;heure;nom;couverts\n${t}`),
  "registre en page web": (t) => readMarkupTable(`<table>${t}`),
  "accusés de réception DPAE": (t) => [parseReturns(t), parseDpaeAr(t)],
  "facture électronique": (t) => [parseFacturX(t), parseFacturXLines(t)],
  "titre de transport": readPassText,
  "document à convertir": (t) => [cleanHtml(t), cleanOpenDocumentXml(t), cleanRelationships(t)],
};

/** Débuts et motifs trop lents pour ce lecteur. Un refus avec un message (« Trop de lignes ») est une bonne réponse. */
async function slowTexts(read: (text: string) => unknown, starts: string[], patterns: string[]) {
  const slow: string[] = [];
  for (const start of starts)
    for (const pattern of patterns) {
      const text = start + pattern.repeat(Math.ceil(LENGTH / pattern.length));
      const at = performance.now();
      try {
        await read(text);
      } catch {
        // Refusé : rien d'autre à vérifier ici.
      }
      const ms = performance.now() - at;
      if (ms > LIMIT_MS) slow.push(`${JSON.stringify(start + pattern)} : ${Math.round(ms)} ms`);
    }
  return slow;
}

describe("textes démesurés", () => {
  for (const [name, read] of Object.entries(READERS))
    it(name, { timeout: 120_000 }, async () => expect(await slowTexts(read, STARTS, PATTERNS)).toEqual([]));
  for (const [name, read] of Object.entries(FILE_READERS))
    it(name, { timeout: 120_000 }, async () => expect(await slowTexts(read, [""], FILE_PATTERNS)).toEqual([]));
});
