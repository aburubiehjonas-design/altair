/**
 * Import des ventes — format pivot enrichi ALTAIR v2 (`csv_altair_v2`, v0.83, règle FIN-SALES-002).
 *
 * Une ligne par article vendu, plus des lignes de paiement facultatives (`type_ligne = paiement`). Ce format est un
 * format pivot ALTAIR : il ne décrit PAS l'export natif de Cashpad, qui n'a pas été analysé (K-008, K-113). Cashpad
 * reste la caisse officielle ; ALTAIR n'importe que des copies et ne modifie jamais ses données fiscales.
 *
 * Règles clés :
 *  - `montant_ttc` est l'encaissé NET (après remise et offert) : c'est lui qui fait le chiffre d'affaires ;
 *  - `remise_ttc` et `offert_ttc` sont des informations de gestion, jamais retirées une seconde fois du CA ;
 *  - `reference` est le numéro de ticket au sens strict ; `ligne` distingue deux articles identiques d'un même ticket ;
 *  - `couverts` est une donnée par ticket (stockée une seule fois, sur la première ligne article) ;
 *  - les lignes de paiement sont hors CA et leur somme doit égaler le TTC du ticket au centime près ;
 *  - colonne absente → NULL (« non fourni ») ; cellule vide → NULL, sauf remise et offert (0,00 = aucune remise).
 */
import { parseCsvRecords } from "@/lib/imports/csv-records";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  montantsEcrits,
  normalizeHeader,
  sha256,
  type ImportIssue,
} from "./sales-csv";
import { montantsDuFichier } from "@/lib/format/milliers";
import { valeurDe } from "@/lib/format/dictionnaire";
import { LIGNES_PAR_ETAPE, dUnTrait, type Etapes } from "./par-etapes";
import { V2_ONLY_COLUMNS, type ParseResultV2, V2_HEADERS, type Lecture } from "./sales-csv-v2-commun";
import { lireLigne } from "./sales-csv-v2-lignes";
import { controlerTickets } from "./sales-csv-v2-tickets";
import { construireLignes } from "./sales-csv-v2-empreintes";

export {
  SALES_V2_COLUMNS,
  SALES_V2_TEMPLATE_EXAMPLE,
  V2_HEADER_ALIASES,
  V2_ONLY_COLUMNS,
  canonicalHeaders,
  parseChannel,
  parseClockTime,
  parseDateTime,
  type ParseResultV2,
  type ParsedPaymentRow,
  type ParsedSaleRowV2,
} from "./sales-csv-v2-commun";

export function parseSalesCsvV2(content: string, opts: { today?: string; mappedExport?: boolean } = {}): ParseResultV2 {
  return dUnTrait(etapesSalesCsvV2(content, opts));
}

/** La même lecture, en étapes : voir `par-etapes`. */
export function* etapesSalesCsvV2(
  content: string,
  opts: { today?: string; mappedExport?: boolean } = {},
): Etapes<ParseResultV2> {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const text = content.replace(/^﻿/, "");
  const fileSha256 = sha256(text);
  const zero = { ht: "0.00", ttc: "0.00", vat: "0.00", rows: 0 };
  const empty = (delimiter = ";", enrichedColumns: string[] = []): ParseResultV2 => ({
    rows: [],
    payments: [],
    errors,
    warnings,
    fileSha256,
    delimiter,
    totals: zero,
    enrichedColumns,
  });

  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    errors.push({ line: 0, message: "Fichier trop volumineux (5 Mo maximum)." });
    return empty();
  }
  const parsed = parseCsvRecords(text, errors, {
    delimitersToGuess: [";", ",", "\t"],
    transformHeader: (h) => valeurDe(V2_HEADERS, normalizeHeader(h)) ?? `__unknown__${normalizeHeader(h)}`,
  });
  if (!parsed) return empty();
  const delimiter = parsed.meta.delimiter || ";";
  for (const e of parsed.errors) errors.push({ line: (e.row ?? 0) + 2, message: `Structure CSV : ${e.message}` });

  const fields = parsed.meta.fields ?? [];
  const has = (c: string) => fields.includes(c);
  const enrichedColumns = V2_ONLY_COLUMNS.filter((c) => has(c));
  for (const req of ["date", "reference", "montant_ttc", "taux_tva"] as const) {
    if (!has(req)) errors.push({ line: 1, column: req, message: `Colonne obligatoire absente : ${req}` });
  }
  for (const f of fields)
    if (f.startsWith("__unknown__"))
      warnings.push({ line: 1, column: f.slice(11), message: `Colonne ignorée : ${f.slice(11)}` });
  if (errors.length) return empty(delimiter, enrichedColumns);
  if (parsed.data.length === 0) {
    errors.push({ line: 0, message: "Le fichier ne contient aucune ligne de vente." });
    return empty(delimiter, enrichedColumns);
  }
  if (parsed.data.length > MAX_IMPORT_ROWS) {
    errors.push({ line: 0, message: `Trop de lignes (${parsed.data.length}). Maximum ${MAX_IMPORT_ROWS} par import.` });
    return empty(delimiter, enrichedColumns);
  }

  const montant = montantsDuFichier(
    montantsEcrits(parsed.data, ["montant_ttc", "montant_ht", "remise_ttc", "offert_ttc"]),
  );
  const lecture: Lecture = { opts, errors, warnings, drafts: [], failedTickets: new Set(), has, montant };
  for (const [idx, r] of parsed.data.entries()) {
    if (idx % LIGNES_PAR_ETAPE === LIGNES_PAR_ETAPE - 1) yield;
    lireLigne(lecture, r, idx);
  }

  const etape = { n: 0 };
  const tickets = yield* controlerTickets(lecture, etape);
  const { rows, payments, ht, ttc, vat } = yield* construireLignes(lecture, tickets, etape);
  if (!errors.length && !rows.length)
    errors.push({ line: 0, message: "Le fichier ne contient aucune ligne article (seulement des paiements)." });
  errors.sort((a, b) => a.line - b.line);

  return {
    rows: errors.length ? [] : rows,
    payments: errors.length ? [] : payments,
    errors,
    warnings,
    fileSha256,
    delimiter,
    totals: { ht: ht.toFixed(), ttc: ttc.toFixed(), vat: vat.toFixed(), rows: rows.length },
    enrichedColumns,
  };
}
