/**
 * Lignes d'une facture fournisseur lues dans son fichier (Finance lot 1, 14/12/2026), quand Pennylane ne donne ni
 * quantité ni prix unitaire (documentation des lignes v2 lue le 14/12/2026 : libellé, montants, TVA seulement).
 * 1. Facture électronique Factur-X / ZUGFeRD (XML CII intégré au PDF) : lignes structurées, exactes.
 * 2. Sinon, texte du PDF lu par les mêmes règles que les bons de livraison (q × p = montant).
 * Un PDF scanné (sans texte) n'est pas lu (« illisible ») : rien n'est deviné. Sans IA, sans service externe.
 * Toutes les valeurs restent des chaînes décimales.
 */
import { balises, contenuDe } from "@/lib/files/balises";
import { D } from "@/lib/finance/decimal";
import { normalizeLabel } from "@/lib/finance/document-match";
import { parseFrenchAmount } from "@/lib/maintenance/invoice-text";
import { parseDeliveryNoteText } from "@/lib/ocr/delivery-note-text";
import type { PennylaneLine } from "./client";
import { valeurDe } from "@/lib/format/dictionnaire";
import { withoutInvisible } from "@/lib/web/action-args";

export type FileSource = "facturx" | "pdf_texte" | "illisible" | "absent" | "erreur";
export interface InvoiceFileRead {
  source: FileSource;
  lines: PennylaneLine[];
  deliveryFeeHt: string | null;
}

/** Le plus gros fichier accepté (une facture de grossiste fait rarement plus de 2 Mo). */
export const INVOICE_FILE_MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 8;
/** Lignes d'une facture électronique au plus : au-delà, fichier fabriqué, rien n'est lu à moitié (C13-182). */
const MAX_LINES = 5_000;

/** Codes d'unité UN/ECE (Factur-X) les plus courants en restauration → unité lisible. */
const UNIT: Record<string, string> = {
  KGM: "kg",
  GRM: "g",
  LTR: "L",
  CLT: "cl",
  MLT: "ml",
  H87: "pièce",
  C62: "pièce",
  XPP: "pièce",
  XCT: "carton",
  XBX: "boîte",
  XBO: "bouteille",
  XCS: "caisse",
  XPK: "colis",
  XSA: "sac",
  XBE: "botte",
};
const FEE = /\b(frais de (port|livraison|transport)|participation (au )?transport|port( et emballage)?|livraison)\b/;

function tagIn(block: string, name: string): string | null {
  for (const { contenu } of balises(block, name, true))
    if (contenu !== null && !contenu.includes("<")) return contenu.trim();
  return null;
}
function attrIn(block: string, name: string, attr: string): string | null {
  const b = balises(block, name, true).next().value;
  return b ? (new RegExp(`\\b${attr}="([^"]*)"`, "u").exec(b.attributs)?.[1] ?? null) : null;
}
const dec = (v: string | null) => {
  if (!v) return null;
  const s = /^-?\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : parseFrenchAmount(v);
  try {
    return s === null ? null : new D(s).toString();
  } catch {
    return null;
  }
};
const isFee = (label: string) => FEE.test(normalizeLabel(label));

/**
 * Lignes d'une facture Factur-X (CII). null si le XML n'en est pas une. Les lignes de frais de port sont retirées des
 * produits et additionnées dans `deliveryFeeHt`, comme les frais de port portés en pied de facture (ChargeIndicator true).
 */
export function parseFacturXLines(xml: string): { lines: PennylaneLine[]; deliveryFeeHt: string | null } | null {
  if (!/CrossIndustryInvoice/u.test(xml)) return null;
  const lines: PennylaneLine[] = [];
  let fee = new D(0);
  let hasFee = false;
  let seen = 0;
  for (const { contenu } of balises(xml, "IncludedSupplyChainTradeLineItem", true)) {
    if (++seen > MAX_LINES) return null;
    const it = contenu ?? "";
    const product = contenuDe(it, "SpecifiedTradeProduct", true) ?? "";
    const label = (tagIn(product, "Name") ?? "").slice(0, 300);
    if (!label) continue;
    const netBlock = contenuDe(it, "NetPriceProductTradePrice", true) ?? "";
    let unitPrice = dec(tagIn(netBlock, "ChargeAmount"));
    const basis = dec(tagIn(netBlock, "BasisQuantity"));
    // Prix donné pour un lot (BasisQuantity 10 : prix pour 10 unités) → ramené à l'unité.
    if (unitPrice && basis && !new D(basis).isZero() && !new D(basis).eq(1))
      unitPrice = new D(unitPrice).div(basis).toDecimalPlaces(4).toString();
    const quantity = dec(tagIn(it, "BilledQuantity"));
    const unitCode = attrIn(it, "BilledQuantity", "unitCode");
    const lineHt = dec(tagIn(it, "LineTotalAmount"));
    const rate = tagIn(contenuDe(it, "ApplicableTradeTax", true) ?? "", "RateApplicablePercent");
    if (isFee(label)) {
      if (lineHt) {
        fee = fee.plus(lineHt);
        hasFee = true;
      }
      continue;
    }
    lines.push({
      label,
      reference: tagIn(product, "SellerAssignedID") ?? tagIn(product, "GlobalID"),
      quantity,
      unit: unitCode ? (valeurDe(UNIT, unitCode) ?? unitCode) : null,
      unitPriceHt: unitPrice,
      lineHt,
      vatRate: rate,
    });
  }
  // Frais en pied de facture (SpecifiedTradeAllowanceCharge avec ChargeIndicator = true et un motif de transport).
  const settlement = contenuDe(xml, "ApplicableHeaderTradeSettlement", true) ?? "";
  for (const { contenu } of balises(settlement, "SpecifiedTradeAllowanceCharge", true)) {
    const ch = contenu ?? "";
    if (tagIn(ch, "Indicator") !== "true") continue;
    const reason = tagIn(ch, "Reason") ?? "";
    const amount = dec(tagIn(ch, "ActualAmount"));
    if (amount && (isFee(reason) || /^(FC|ABK|DL)$/.test(tagIn(ch, "ReasonCode") ?? ""))) {
      fee = fee.plus(amount);
      hasFee = true;
    }
  }
  return { lines, deliveryFeeHt: hasFee && fee.gt(0) ? fee.toString() : null };
}

/** Frais de port écrits dans le texte d'une facture (« Frais de port 15,00 »), additionnés ; null si aucun. */
export function feeFromText(text: string): string | null {
  let total = new D(0);
  let found = false;
  for (const row of text.split(/\r?\n/)) {
    // Une ligne de frais tient en quelques dizaines de signes.
    if (row.length > 1000) continue;
    const n = normalizeLabel(row);
    if (!FEE.test(n) || /\b(adresse|livre a|date|offert|gratuit|franco)\b/.test(n)) continue;
    const amounts = [...row.matchAll(/(?<!\d)(\d{1,3}(?:[ .\u00a0\u202f]\d{3}){1,4},\d{2}|\d{1,13}[.,]\d{2})(?!\d)/gu)]
      .map((m) => parseFrenchAmount(m[1]!))
      .filter((x): x is string => x !== null);
    const last = amounts[amounts.length - 1];
    if (last && new D(last).gt(0)) {
      total = total.plus(last);
      found = true;
    }
  }
  return found ? total.toString() : null;
}

/** Texte lu au plus : plusieurs centaines de pages de facture. */
const MAX_TEXT = 1_000_000;

/** Lignes d'un texte de facture (règles des bons de livraison) ; les frais de port à part. */
export function linesFromText(
  text: string,
  expectedNames: readonly string[] = [],
): { lines: PennylaneLine[]; deliveryFeeHt: string | null } {
  text = text.slice(0, MAX_TEXT);
  const note = parseDeliveryNoteText(text, expectedNames);
  return {
    // Sans produits attendus, seules les lignes cohérentes (quantité × prix = montant) sont gardées : pas d'adresse prise pour un produit.
    lines: note.lines
      .filter((l) => !isFee(l.label) && (expectedNames.length > 0 || l.unitPriceHt !== null))
      .map((l) => ({ ...l, vatRate: null })),
    deliveryFeeHt: feeFromText(text),
  };
}

/** Lit un PDF de facture : Factur-X d'abord, sinon son texte. Ne lève jamais d'erreur. */
export async function readInvoiceFile(
  bytes: Uint8Array,
  expectedNames: readonly string[] = [],
): Promise<InvoiceFileRead> {
  const isPdf = bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (!isPdf) return { source: "illisible", lines: [], deliveryFeeHt: null };
  try {
    // PDF lu dans un processus borné (audit cyber CX-08) : une « bombe » PDF ne peut plus arrêter le serveur.
    const { readPdfSandboxed, itemsText } = await import("@/lib/files/pdf-sandbox");
    const pdf = await readPdfSandboxed(bytes, { attachments: true, items: true, maxPages: MAX_PAGES });
    for (const a of pdf.attachments ?? []) {
      const fx = parseFacturXLines(withoutInvisible(new TextDecoder().decode(a.content)));
      if (fx && fx.lines.length) return { source: "facturx", ...fx };
    }
    const text = itemsText(pdf.items ?? []);
    if (!/[a-z]{3}/i.test(text)) return { source: "illisible", lines: [], deliveryFeeHt: null };
    const read = linesFromText(text, expectedNames);
    return read.lines.length
      ? { source: "pdf_texte", ...read }
      : { source: "illisible", lines: [], deliveryFeeHt: read.deliveryFeeHt };
  } catch {
    return { source: "illisible", lines: [], deliveryFeeHt: null };
  }
}

/** Les lignes Pennylane suffisent-elles pour comparer au prix commandé (quantité et prix ou montant sur chaque ligne) ? */
export const linesHaveQuantities = (lines: readonly PennylaneLine[] | null | undefined): boolean =>
  !!lines?.length && lines.every((l) => l.quantity !== null && (l.unitPriceHt !== null || l.lineHt !== null));

/** Lignes retenues pour le contrôle : celles de Pennylane si elles ont les quantités, sinon celles du fichier. */
export function effectiveLines(r: {
  lines: PennylaneLine[] | null;
  fileLines?: PennylaneLine[] | null;
}): PennylaneLine[] | null {
  if (linesHaveQuantities(r.lines)) return r.lines;
  if (r.fileLines?.length) return r.fileLines;
  return r.lines;
}
