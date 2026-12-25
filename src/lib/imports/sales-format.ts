/**
 * Choix du format d'un fichier de ventes : ALTAIR v1 (simple) ou ALTAIR v2 (enrichi). Détection par les en-têtes,
 * avec choix forcé possible (ADR-086). Le v1 garde exactement le comportement historique : les colonnes v2 sont alors
 * ignorées avec l'avertissement « Colonne ignorée ».
 *
 * Revue v0.83 : la détection automatique ne passe au v2 que sur la colonne `type_ligne`, qui n'existe que dans le
 * format v2 (première colonne du modèle). Des colonnes courantes comme « service », « table », « article » ou
 * « remise » étaient ignorées par le v1 : un ancien fichier qui les porte reste lu en v1 et garde son sens (couverts
 * additionnés par ligne, pas de contrôle par ticket). Un avertissement propose alors de choisir le v2.
 */
import { dUnTrait, type Etapes } from "./par-etapes";
import { etapesSalesCsv, type ImportIssue, type ParsedSaleRow } from "./sales-csv";
import {
  V2_ONLY_COLUMNS,
  canonicalHeaders,
  etapesSalesCsvV2,
  type ParsedPaymentRow,
  type ParsedSaleRowV2,
} from "./sales-csv-v2";

export type SalesFormat = "v1" | "v2";
export type SalesFormatChoice = "auto" | SalesFormat;
export const SALES_SOURCE: Record<SalesFormat, string> = { v1: "csv_altair_v1", v2: "csv_altair_v2" };

/** Colonne qui signe le format v2 en détection automatique (jamais présente dans un fichier v1). */
export const V2_MARKER_COLUMN = "type_ligne";

/** v2 si et seulement si la colonne `type_ligne` est présente ; sinon v1 (comportement historique). */
export function detectSalesFormat(headers: readonly string[]): SalesFormat {
  return headers.includes(V2_MARKER_COLUMN) ? "v2" : "v1";
}

export interface SalesImportParse {
  format: SalesFormat;
  detected: boolean;
  rows: (ParsedSaleRow & Partial<Omit<ParsedSaleRowV2, keyof ParsedSaleRow>>)[];
  payments: ParsedPaymentRow[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
  fileSha256: string;
  totals: { ht: string; ttc: string; vat: string; rows: number };
  enrichedColumns: string[];
}

export function parseSalesImport(
  content: string,
  opts: { today?: string; format?: SalesFormatChoice; mappedExport?: boolean } = {},
): SalesImportParse {
  return dUnTrait(etapesSalesImport(content, opts));
}

/** La même lecture, en étapes : voir `par-etapes`. */
export function* etapesSalesImport(
  content: string,
  opts: { today?: string; format?: SalesFormatChoice; mappedExport?: boolean } = {},
): Etapes<SalesImportParse> {
  const choice = opts.format ?? "auto";
  const headers = choice === "auto" ? canonicalHeaders(content) : [];
  const format: SalesFormat = choice === "auto" ? detectSalesFormat(headers) : choice;
  if (format === "v1") {
    const r = yield* etapesSalesCsv(content, { today: opts.today });
    const warnings = [...r.warnings];
    const v2 = new Set<string>(V2_ONLY_COLUMNS);
    const enriched = [...new Set(headers.filter((h) => v2.has(h)))];
    if (choice === "auto" && enriched.length) {
      warnings.unshift({
        line: 1,
        message: `Fichier lu au format ALTAIR v1 (pas de colonne type_ligne) : colonnes ${enriched.join(", ")} ignorées. S'il s'agit de données enrichies, choisissez le format ALTAIR v2.`,
      });
    }
    return {
      format,
      detected: choice === "auto",
      rows: r.rows,
      payments: [],
      errors: r.errors,
      warnings,
      fileSha256: r.fileSha256,
      totals: r.totals,
      enrichedColumns: [],
    };
  }
  const r = yield* etapesSalesCsvV2(content, { today: opts.today, mappedExport: opts.mappedExport });
  const warnings = [...r.warnings];
  const v2 = new Set<string>(V2_ONLY_COLUMNS);
  if (choice === "auto" && r.errors.some((e) => e.column && v2.has(e.column))) {
    warnings.unshift({
      line: 1,
      message:
        "Format ALTAIR v2 détecté automatiquement d'après les en-têtes. Si ces colonnes ne sont pas des données enrichies, choisissez le format ALTAIR v1.",
    });
  }
  return {
    format,
    detected: choice === "auto",
    rows: r.rows,
    payments: r.payments,
    errors: r.errors,
    warnings,
    fileSha256: r.fileSha256,
    totals: r.totals,
    enrichedColumns: r.enrichedColumns,
  };
}
