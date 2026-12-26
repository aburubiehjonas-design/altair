/**
 * Import des ventes — format canonique ALTAIR (CSV/Excel enregistré en CSV).
 *
 * Le format d'export natif de Cashpad n'a PAS été vérifié (INTEGRATION_REGISTRY.md).
 * Ce gabarit est donc un format pivot documenté ; un mappage Cashpad sera ajouté
 * dès qu'un export réel aura été obtenu et analysé.
 *
 * Colonnes (en-têtes insensibles à la casse et aux accents) :
 *   date            obligatoire  AAAA-MM-JJ ou JJ/MM/AAAA
 *   reference       obligatoire  n° de ticket ou identifiant de ligne
 *   categorie       optionnelle  ex. « Cuisine », « Boissons »
 *   montant_ttc     obligatoire  décimal, virgule ou point
 *   taux_tva        obligatoire  10, 10 %, 0,1, 5,5, 20…
 *   montant_ht      optionnelle  si présent, contrôle de cohérence à ±0,01 €
 *   couverts        optionnelle  entier ≥ 0
 *   mode_paiement   optionnelle  ex. CB, Espèces
 */
import { montantsDuFichier } from "@/lib/format/milliers";
import { euroCents } from "@/lib/format/nombre-saisi";
import { parseCsvRecords } from "@/lib/imports/csv-records";
import { createHash } from "node:crypto";
import { D, Money, fromTTC, parseVatRate, FinancialInputError } from "@/lib/finance";
import { valeurDe } from "@/lib/format/dictionnaire";
import { LIGNES_PAR_ETAPE, dUnTrait, type Etapes } from "./par-etapes";

export const SALES_TEMPLATE_HEADERS = [
  "date",
  "reference",
  "categorie",
  "montant_ttc",
  "taux_tva",
  "montant_ht",
  "couverts",
  "mode_paiement",
] as const;

export const SALES_TEMPLATE_EXAMPLE =
  "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n" +
  "2026-11-02;T-000123;Cuisine;45,50;10;41,36;2;CB\n" +
  "2026-11-02;T-000124;Boissons;12,00;20;10,00;;Espèces\n";

export const MAX_IMPORT_ROWS = 50_000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export interface ParsedSaleRow {
  line: number;
  businessDate: string;
  ticketRef: string;
  category: string | null;
  amountHt: string;
  vatRate: string;
  vatAmount: string;
  amountTtc: string;
  covers: number | null;
  paymentMethod: string | null;
  rowHash: string;
}

export interface ImportIssue {
  line: number;
  column?: string;
  message: string;
}

export interface ParseResult {
  rows: ParsedSaleRow[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
  fileSha256: string;
  delimiter: string;
  totals: { ht: string; ttc: string; vat: string; rows: number };
}

export const normalizeHeader = (h: string) =>
  h
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

export const HEADER_ALIASES: Record<string, (typeof SALES_TEMPLATE_HEADERS)[number]> = {
  date: "date",
  date_vente: "date",
  jour: "date",
  reference: "reference",
  ref: "reference",
  ticket: "reference",
  numero_ticket: "reference",
  reference_ticket: "reference",
  categorie: "categorie",
  category: "categorie",
  famille: "categorie",
  montant_ttc: "montant_ttc",
  ttc: "montant_ttc",
  total_ttc: "montant_ttc",
  taux_tva: "taux_tva",
  tva: "taux_tva",
  tva_taux: "taux_tva",
  montant_ht: "montant_ht",
  ht: "montant_ht",
  total_ht: "montant_ht",
  couverts: "couverts",
  nb_couverts: "couverts",
  covers: "couverts",
  mode_paiement: "mode_paiement",
  paiement: "mode_paiement",
  moyen_paiement: "mode_paiement",
};

export function parseFrenchDecimal(raw: string): string {
  let s = euroCents(raw)
    .trim()
    .replace(/[\s  €]/g, "")
    .replace(/eur(?:os?)?$/i, "");
  if (s.includes(",") && s.includes(".")) {
    // Virgule ET point : le DERNIER est le séparateur décimal, l'autre sépare les milliers par groupes de 3
    // (« 1.234,50 » et « 1,234.50 » valent 1234.50 ; avant la revue v0.83, « 1,234.50 » était lu 1,2345 sans erreur).
    const decimalSep = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    const groupSep = decimalSep === "," ? "." : ",";
    const cut = s.lastIndexOf(decimalSep);
    const intPart = s.slice(0, cut);
    const fracPart = s.slice(cut + 1);
    const grouped = groupSep === "." ? /^[+-]?\d{1,3}(\.\d{3})+$/ : /^[+-]?\d{1,3}(,\d{3})+$/;
    if (!grouped.test(intPart))
      throw new FinancialInputError(`montant invalide « ${raw} » (séparateur de milliers mal placé)`);
    s = `${intPart.split(groupSep).join("")}.${fracPart}`;
  } else s = s.replace(",", ".");
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) throw new FinancialInputError(`montant invalide « ${raw} »`);
  return s;
}

/** Les montants écrits dans ces colonnes : ils disent quel signe sépare les centimes (C19-242). */
export function* montantsEcrits(rows: readonly Record<string, string>[], colonnes: readonly string[]) {
  for (const r of rows) for (const c of colonnes) if (r[c]) yield String(r[c]);
}

/** Nombre de couverts entier : « 2 », et « 2,0 » ou « 2.00 » des tableurs et des caisses (C19-085). null si invalide. */
export function parseCovers(raw: string): number | null {
  const m = /^(\d{1,5})(?:[.,]0+)?$/.exec(raw.trim());
  const n = m ? Number(m[1]) : null;
  return n !== null && n <= 10_000 ? n : null;
}

/** AAAA-MM-JJ ou JJ/MM/AAAA, et les écritures voisines des caisses : 2/11/2026, 02/11/26, 02.11.2026, 2026/11/02 (C19-243). */
export function parseDate(raw: string): string {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(s);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(s)))
    [d, m, y] = [Number(match[1]), Number(match[3]), Number(match[4]!.padStart(4, "20"))];
  else throw new FinancialInputError(`date invalide « ${raw} » (attendu AAAA-MM-JJ ou JJ/MM/AAAA)`);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d)
    throw new FinancialInputError(`date inexistante « ${raw} »`);
  return dt.toISOString().slice(0, 10);
}

export function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * Empreinte d'une ligne de vente v1 (contrôle de doublon). Formule inchangée depuis la v0.1 : elle est partagée avec le
 * format v2 pour qu'une même vente sans champ enrichi ait la même empreinte dans les deux formats (FIN-SALES-002).
 */
export function v1RowHash(r: {
  businessDate: string;
  ticketRef: string;
  category: string | null;
  ttc: string;
  rate: string;
  paymentMethod: string | null;
}): string {
  return sha256([r.businessDate, r.ticketRef, r.category ?? "", r.ttc, r.rate, r.paymentMethod ?? ""].join("|"));
}

export function parseSalesCsv(content: string, opts: { today?: string } = {}): ParseResult {
  return dUnTrait(etapesSalesCsv(content, opts));
}

/** La même lecture, en étapes : voir `par-etapes`. */
export function* etapesSalesCsv(content: string, opts: { today?: string } = {}): Etapes<ParseResult> {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const text = content.replace(/^﻿/, "");
  const fileSha256 = sha256(text);
  const empty = {
    rows: [],
    errors,
    warnings,
    fileSha256,
    delimiter: ";",
    totals: { ht: "0.00", ttc: "0.00", vat: "0.00", rows: 0 },
  };

  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    errors.push({ line: 0, message: "Fichier trop volumineux (5 Mo maximum)." });
    return empty;
  }
  const parsed = parseCsvRecords(text, errors, {
    delimitersToGuess: [";", ",", "\t"],
    transformHeader: (h) => valeurDe(HEADER_ALIASES, normalizeHeader(h)) ?? `__unknown__${normalizeHeader(h)}`,
  });
  if (!parsed) return empty;
  const delimiter = parsed.meta.delimiter || ";";
  for (const e of parsed.errors) errors.push({ line: (e.row ?? 0) + 2, message: `Structure CSV : ${e.message}` });

  const fields = parsed.meta.fields ?? [];
  for (const req of ["date", "reference", "montant_ttc", "taux_tva"] as const) {
    if (!fields.includes(req)) errors.push({ line: 1, column: req, message: `Colonne obligatoire absente : ${req}` });
  }
  for (const f of fields)
    if (f.startsWith("__unknown__"))
      warnings.push({ line: 1, column: f.slice(11), message: `Colonne ignorée : ${f.slice(11)}` });
  if (errors.length) return { ...empty, delimiter };
  if (parsed.data.length === 0) {
    errors.push({ line: 0, message: "Le fichier ne contient aucune ligne de vente." });
    return { ...empty, delimiter };
  }
  if (parsed.data.length > MAX_IMPORT_ROWS) {
    errors.push({ line: 0, message: `Trop de lignes (${parsed.data.length}). Maximum ${MAX_IMPORT_ROWS} par import.` });
    return { ...empty, delimiter };
  }

  const rows: ParsedSaleRow[] = [];
  const seen = new Map<string, number>();
  let ht = Money.zero(),
    ttc = Money.zero(),
    vat = Money.zero();

  const montant = montantsDuFichier(montantsEcrits(parsed.data, ["montant_ttc", "montant_ht"]));
  const lireLigne = (r: (typeof parsed.data)[number], idx: number) => {
    const line = idx + 2;
    const rowErrors: ImportIssue[] = [];
    const get = (k: string) => (r[k] ?? "").toString().trim();
    let businessDate = "";
    try {
      businessDate = parseDate(get("date"));
    } catch (e) {
      rowErrors.push({ line, column: "date", message: (e as Error).message });
    }
    if (businessDate && opts.today && businessDate > opts.today)
      rowErrors.push({
        line,
        column: "date",
        message: `date future « ${businessDate.split("-").reverse().join("/")} »`,
      });
    const ticketRef = get("reference");
    if (!ticketRef) rowErrors.push({ line, column: "reference", message: "référence obligatoire" });
    if (ticketRef.length > 120)
      rowErrors.push({ line, column: "reference", message: "référence trop longue (120 caractères max.)" });

    let breakdown: ReturnType<typeof fromTTC> | null = null;
    let rate: D | null = null;
    let amount: Money | null = null;
    try {
      rate = parseVatRate(get("taux_tva"));
    } catch (e) {
      rowErrors.push({ line, column: "taux_tva", message: (e as Error).message });
    }
    try {
      amount = Money.of(parseFrenchDecimal(montant(get("montant_ttc"))));
    } catch (e) {
      rowErrors.push({ line, column: "montant_ttc", message: (e as Error).message });
    }
    if (rate && amount) breakdown = fromTTC(amount, rate);
    if (breakdown && get("montant_ht")) {
      try {
        const declared = Money.of(parseFrenchDecimal(montant(get("montant_ht")))).round();
        const diff = declared.sub(breakdown.ht).amount.abs();
        if (diff.greaterThan(new D("0.01"))) {
          rowErrors.push({
            line,
            column: "montant_ht",
            message: `incohérence HT/TTC : HT déclaré ${declared.toFixed()} ≠ HT recalculé ${breakdown.ht.toFixed()}`,
          });
        } else if (!diff.isZero()) {
          // Le HT de la caisse fait foi s'il est cohérent à 1 centime près.
          breakdown = { ...breakdown, ht: declared, vat: breakdown.ttc.sub(declared) };
          warnings.push({
            line,
            column: "montant_ht",
            message: "écart d'arrondi de 0,01 € : HT de la source conservé",
          });
        }
      } catch (e) {
        rowErrors.push({ line, column: "montant_ht", message: (e as Error).message });
      }
    }
    let covers: number | null = null;
    if (get("couverts")) {
      const c = parseCovers(get("couverts"));
      if (c === null)
        rowErrors.push({ line, column: "couverts", message: `nombre de couverts invalide « ${get("couverts")} »` });
      else covers = c;
    }
    if (rowErrors.length || !breakdown) {
      errors.push(...rowErrors);
      return;
    }

    const category = get("categorie").slice(0, 80) || null;
    const paymentMethod = get("mode_paiement").slice(0, 40) || null;
    const rowHash = v1RowHash({
      businessDate,
      ticketRef,
      category,
      ttc: breakdown.ttc.toFixed(),
      rate: breakdown.rate.toString(),
      paymentMethod,
    });
    const prev = seen.get(rowHash);
    if (prev) {
      errors.push({ line, message: `ligne en double (identique à la ligne ${prev})` });
      return;
    }
    seen.set(rowHash, line);
    if (breakdown.ttc.isNegative())
      warnings.push({ line, message: "montant négatif (remboursement ou annulation) conservé tel quel" });

    ht = ht.add(breakdown.ht);
    ttc = ttc.add(breakdown.ttc);
    vat = vat.add(breakdown.vat);
    rows.push({
      line,
      businessDate,
      ticketRef,
      category,
      amountHt: breakdown.ht.toFixed(),
      vatRate: breakdown.rate.toFixed(4),
      vatAmount: breakdown.vat.toFixed(),
      amountTtc: breakdown.ttc.toFixed(),
      covers,
      paymentMethod,
      rowHash,
    });
  };
  for (const [idx, r] of parsed.data.entries()) {
    if (idx % LIGNES_PAR_ETAPE === LIGNES_PAR_ETAPE - 1) yield;
    lireLigne(r, idx);
  }

  return {
    rows: errors.length ? [] : rows,
    errors,
    warnings,
    fileSha256,
    delimiter,
    totals: { ht: ht.toFixed(), ttc: ttc.toFixed(), vat: vat.toFixed(), rows: rows.length },
  };
}
