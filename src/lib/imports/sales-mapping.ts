/**
 * Import assisté d'un export de caisse quelconque (v0.102) : les colonnes du fichier sont associées une fois aux colonnes
 * du format ALTAIR v2, puis l'association est mémorisée (profil reconnu par la signature des en-têtes). Les imports
 * suivants du même logiciel de caisse se font sans aucune saisie. Le fichier converti passe ensuite par tous les
 * contrôles de l'import v2 (TVA, dates, cohérence par ticket, doublons) : rien n'est importé s'il reste une erreur.
 *
 * Aucune hypothèse sur un format natif de caisse (Cashpad ou autre) : les suggestions viennent seulement des noms de
 * colonnes, et c'est l'utilisateur qui valide l'association la première fois.
 */
import { valeurDe } from "@/lib/format/dictionnaire";
import Papa from "papaparse";
import { MAX_IMPORT_COLUMNS, TOO_WIDE, parseCsvRecords } from "@/lib/imports/csv-records";
import { createHash } from "node:crypto";
import { D, toDecimal } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance/money";
import { addDays } from "@/lib/finance/recurrence";
import { montantsDuFichier } from "@/lib/format/milliers";
import { pluriel } from "@/lib/format/pluriel";
import { SERVICE_DAY_CUTOFF_HOUR } from "@/lib/team/clock";
import {
  HEADER_ALIASES,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  montantsEcrits,
  normalizeHeader,
  parseFrenchDecimal,
  type ImportIssue,
} from "./sales-csv";
import { V2_HEADER_ALIASES, parseDateTime } from "./sales-csv-v2";

export { MAPPING_TARGETS, VAT_RATES, type MappingTarget, type SalesMapping } from "./sales-mapping-targets";
import { MAPPING_TARGETS, VAT_RATES, type MappingTarget, type SalesMapping } from "./sales-mapping-targets";
const TARGET_KEYS = new Set<string>(MAPPING_TARGETS.map((t) => t.key));

/** Synonymes courants (exports de caisse, tableurs, anglais) en plus des alias des formats ALTAIR. */
const SYNONYMS: Record<string, MappingTarget> = {
  date_de_vente: "date",
  date_ticket: "date",
  date_du_ticket: "date",
  business_date: "date",
  sale_date: "date",
  date_commande: "date",
  jour_de_vente: "date",
  date_heure: "date_heure",
  horodatage: "date_heure",
  datetime: "date_heure",
  date_et_heure: "date_heure",
  timestamp: "date_heure",
  created_at: "date_heure",
  date_heure_vente: "date_heure",
  time: "heure",
  heure_de_vente: "heure",
  heure_ticket: "heure",
  n_ticket: "reference",
  no_ticket: "reference",
  num_ticket: "reference",
  numero_de_ticket: "reference",
  ticket_id: "reference",
  id_ticket: "reference",
  receipt: "reference",
  receipt_number: "reference",
  order_id: "reference",
  commande: "reference",
  n_commande: "reference",
  numero_commande: "reference",
  addition: "reference",
  n_addition: "reference",
  libelle: "produit",
  libelle_article: "produit",
  nom_article: "produit",
  nom_produit: "produit",
  item: "produit",
  product: "produit",
  product_name: "produit",
  item_name: "produit",
  code: "code_article",
  product_code: "code_article",
  item_code: "code_article",
  ean: "code_article",
  famille_article: "categorie",
  rayon: "categorie",
  sous_famille: "categorie",
  category_name: "categorie",
  quantity: "quantite",
  quantites: "quantite",
  nb: "quantite",
  nombre: "quantite",
  montant: "montant_ttc",
  prix_ttc: "montant_ttc",
  total: "montant_ttc",
  total_ligne: "montant_ttc",
  amount: "montant_ttc",
  gross: "montant_ttc",
  ca_ttc: "montant_ttc",
  prix: "montant_ttc",
  prix_unitaire_ttc: "montant_ttc",
  pu_ttc: "montant_ttc",
  unit_price: "montant_ttc",
  prix_ht: "montant_ht",
  ca_ht: "montant_ht",
  net: "montant_ht",
  taux: "taux_tva",
  vat: "taux_tva",
  vat_rate: "taux_tva",
  tax_rate: "taux_tva",
  taux_de_tva: "taux_tva",
  tva_pct: "taux_tva",
  remises: "remise_ttc",
  discount: "remise_ttc",
  montant_remise: "remise_ttc",
  gratuit: "offert_ttc",
  offre: "offert_ttc",
  comp: "offert_ttc",
  montant_offert: "offert_ttc",
  pax: "couverts",
  nb_pax: "couverts",
  nombre_couverts: "couverts",
  guests: "couverts",
  employe: "serveur",
  caissier: "serveur",
  utilisateur: "serveur",
  staff: "serveur",
  waiter: "serveur",
  server: "serveur",
  operateur: "serveur",
  n_de_table: "table",
  table_name: "table",
  numero_de_table: "table",
  periode: "service",
  service_name: "service",
  shift: "service",
  type_de_vente: "canal",
  channel: "canal",
  mode_de_vente: "canal",
  type_commande: "canal",
  mode_de_paiement: "mode_paiement",
  moyen_de_paiement: "mode_paiement",
  reglement: "mode_paiement",
  payment: "mode_paiement",
  payment_method: "mode_paiement",
  type_paiement: "mode_paiement",
};

export interface SniffResult {
  headers: string[];
  delimiter: string;
  rowCount: number;
  sample: string[][];
  errors: ImportIssue[];
}

/** En-têtes, séparateur et cinq premières lignes du fichier, sans rien interpréter. */
export function sniffCsv(content: string): SniffResult {
  const text = content.replace(/^﻿/, "");
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES)
    return {
      headers: [],
      delimiter: ";",
      rowCount: 0,
      sample: [],
      errors: [{ line: 0, message: "Fichier trop volumineux (5 Mo maximum)." }],
    };
  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: "greedy",
    delimitersToGuess: [";", ",", "\t", "|"],
  });
  if ((parsed.data[0]?.length ?? 0) > MAX_IMPORT_COLUMNS)
    return { headers: [], delimiter: ";", rowCount: 0, sample: [], errors: [{ line: 1, message: TOO_WIDE }] };
  const [head, ...rows] = parsed.data;
  const headers = (head ?? []).map((h) => String(h).trim());
  const errors: ImportIssue[] = parsed.errors
    .slice(0, 5)
    .map((e) => ({ line: (e.row ?? 0) + 1, message: `Structure CSV : ${e.message}` }));
  if (!headers.length || headers.every((h) => !h))
    errors.push({ line: 1, message: "Aucune ligne d'en-tête : la première ligne doit nommer les colonnes." });
  const dup = headers.find((h, i) => h && headers.indexOf(h) !== i);
  if (dup) errors.push({ line: 1, message: `Deux colonnes portent le même nom « ${dup} » : renommez-en une.` });
  if (rows.length > MAX_IMPORT_ROWS)
    errors.push({ line: 0, message: `Trop de lignes (${rows.length}). Maximum ${MAX_IMPORT_ROWS} par import.` });
  return {
    headers,
    delimiter: parsed.meta.delimiter || ";",
    rowCount: rows.length,
    sample: rows.slice(0, 5).map((r) => r.map((c) => String(c ?? ""))),
    errors,
  };
}

/** Le fichier est-il déjà au format ALTAIR (v1 ou v2) ? Il faut les quatre colonnes obligatoires, sous un nom reconnu. */
export function isAltairFormat(headers: readonly string[]): boolean {
  const known = new Set(
    headers
      .map(
        (h) =>
          valeurDe<string>(HEADER_ALIASES, normalizeHeader(h)) ??
          valeurDe<string>(V2_HEADER_ALIASES, normalizeHeader(h)),
      )
      .filter(Boolean),
  );
  return ["date", "reference", "montant_ttc", "taux_tva"].every((k) => known.has(k as never));
}

/** Signature stable des en-têtes (ordre et casse ignorés) : reconnaît le même export d'un import à l'autre. */
export function headerSignature(headers: readonly string[]): string {
  const norm = [...new Set(headers.map(normalizeHeader).filter(Boolean))].sort();
  return createHash("sha256").update(norm.join("\u0001")).digest("hex");
}

/** Association proposée à partir des seuls noms de colonnes ; à valider par l'utilisateur. */
export function suggestMapping(headers: readonly string[]): SalesMapping {
  const columns: Partial<Record<MappingTarget, string>> = {};
  for (const h of headers) {
    const n = normalizeHeader(h)
      .replace(/[^a-z0-9_]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
    const target = (valeurDe<string>(SYNONYMS, n) ??
      valeurDe<string>(HEADER_ALIASES, n) ??
      valeurDe<string>(V2_HEADER_ALIASES, n)) as MappingTarget | "type_ligne" | undefined;
    if (!target || target === "type_ligne" || !TARGET_KEYS.has(target) || columns[target]) continue;
    columns[target] = h;
  }
  if (columns.date_heure && columns.date && columns.date === columns.date_heure) delete columns.date;
  const priceLike = columns.montant_ttc ? /prix|unit|pu_/i.test(normalizeHeader(columns.montant_ttc)) : false;
  // Sans colonne Quantité, « prix unitaire » serait refusé : une ligne vaut son prix (C19-126).
  return { columns, amountMode: priceLike && columns.quantite ? "unit_price" : "line_total", fixedVatRate: null };
}

/** Problèmes bloquants d'une association (avant toute conversion). */
export function mappingProblems(m: SalesMapping, headers: readonly string[]): string[] {
  const p: string[] = [];
  const has = new Set(headers);
  for (const [k, h] of Object.entries(m.columns))
    if (h && !has.has(h)) p.push(`Colonne « ${h} » (pour ${k}) absente du fichier.`);
  if (!m.columns.date && !m.columns.date_heure) p.push("Choisissez la colonne de la date de vente.");
  if (!m.columns.reference) p.push("Choisissez la colonne du numéro de ticket.");
  if (!m.columns.montant_ttc) p.push("Choisissez la colonne du montant TTC.");
  if (!m.columns.taux_tva && !m.fixedVatRate)
    p.push("Choisissez la colonne du taux de TVA, ou un taux unique pour tout le fichier.");
  if (m.fixedVatRate && !(VAT_RATES as readonly string[]).includes(m.fixedVatRate))
    p.push("Taux de TVA unique inconnu.");
  if (m.amountMode === "unit_price" && !m.columns.quantite)
    p.push("Le mode « prix unitaire » demande la colonne Quantité.");
  const used = Object.values(m.columns).filter(Boolean);
  const dup = used.find((h, i) => used.indexOf(h) !== i);
  if (dup && !(m.columns.date_heure === dup && (m.columns.date === dup || m.columns.heure === dup)))
    p.push(`La colonne « ${dup} » est associée deux fois.`);
  return p;
}

/** Taux de TVA du fichier → pourcentage (« 10 », « 10 % », « 0,10 », « 10,0 »). Une fraction (< 1) est convertie. */
export function normalizeVatCell(raw: string): string {
  const s = raw.replace(/%/g, "").trim();
  if (!s) return "";
  const d = toDecimal(parseFrenchDecimal(s), "taux de TVA");
  const pct = d.gt(0) && d.lt(1) ? d.times(100) : d;
  return pct.toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",");
}

const V2_ORDER = [
  "type_ligne",
  "date",
  "heure",
  "reference",
  "ligne",
  "service",
  "canal",
  "serveur",
  "table",
  "categorie",
  "produit",
  "code_article",
  "quantite",
  "montant_ttc",
  "taux_tva",
  "montant_ht",
  "remise_ttc",
  "offert_ttc",
  "couverts",
  "mode_paiement",
] as const;
const cell = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export interface ConvertResult {
  content: string;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  rows: number;
}

/**
 * Convertit le fichier en ALTAIR v2 (une ligne article par ligne du fichier, même ordre : les numéros de ligne des erreurs
 * restent ceux du fichier d'origine). Seules les colonnes associées sont écrites : une colonne non associée reste
 * « Donnée manquante » (et non 0). Montant en prix unitaire : TTC = prix × quantité, arrondi au centime.
 */
export function convertWithMapping(content: string, m: SalesMapping): ConvertResult {
  const sniff = sniffCsv(content);
  const errors: ImportIssue[] = [...sniff.errors];
  const warnings: ImportIssue[] = [];
  const problems = mappingProblems(m, sniff.headers);
  for (const msg of problems) errors.push({ line: 1, message: msg });
  if (errors.length) return { content: "", errors, warnings, rows: 0 };
  const text = content.replace(/^﻿/, "");
  const parsed = parseCsvRecords(text, errors, {
    delimitersToGuess: [";", ",", "\t", "|"],
    transformHeader: (h) => h.trim(),
  });
  if (!parsed) return { content: "", errors, warnings, rows: 0 };
  const outCols = V2_ORDER.filter((c) => !(c === "montant_ht" && m.amountMode === "unit_price")).filter(
    (c) =>
      c === "type_ligne" ||
      (c === "taux_tva" && m.fixedVatRate) ||
      (c === "date" && m.columns.date_heure) ||
      (c === "heure" && m.columns.date_heure) ||
      m.columns[c as MappingTarget],
  );
  const lines = [outCols.join(";")];
  const argent = (["montant_ttc", "montant_ht", "remise_ttc", "offert_ttc"] as const).filter((k) => m.columns[k]);
  const montant = montantsDuFichier(
    montantsEcrits(
      parsed.data,
      argent.map((k) => m.columns[k]!),
    ),
  );
  let afterMidnight = 0,
    noQuantity = 0;
  parsed.data.forEach((r, i) => {
    const line = i + 2;
    const get = (k: MappingTarget) => (m.columns[k] ? String(r[m.columns[k]!] ?? "").trim() : "");
    const v: Record<string, string> = { type_ligne: "article" };
    for (const c of outCols) if (c !== "type_ligne" && m.columns[c as MappingTarget]) v[c] = get(c as MappingTarget);
    try {
      if (m.columns.date_heure) {
        const raw = get("date_heure");
        const dt = raw ? parseDateTime(raw) : null;
        // C19-078 : la colonne « date et heure » donne l'instant de la vente. Une vente de 0 h à 5 h appartient à la soirée de
        // la veille (journée de service), sinon la soirée est coupée en deux et le lendemain gonflé.
        const night = !m.columns.date && !!dt?.time && Number(dt.time.slice(0, 2)) < SERVICE_DAY_CUTOFF_HOUR;
        if (night) afterMidnight++;
        if (!m.columns.date) v.date = dt ? (night ? addDays(dt.date, -1) : dt.date) : "";
        if (!m.columns.heure) v.heure = dt?.time ? dt.time.slice(0, 5) : "";
      }
      if (m.columns.taux_tva) v.taux_tva = normalizeVatCell(get("taux_tva"));
      else if (m.fixedVatRate) v.taux_tva = m.fixedVatRate.replace(".", ",");
      if (m.amountMode === "unit_price") {
        const price = get("montant_ttc"),
          qty = get("quantite");
        // Le total calculé s'écrit avec une virgule : les remises et les offerts perdent ici leurs milliers, avant de s'y mêler.
        for (const k of argent)
          if (k !== "montant_ht" && v[k]) v[k] = parseFrenchDecimal(montant(v[k])).replace(".", ",");
        if (price && qty) {
          const total = Money.of(parseFrenchDecimal(montant(price)))
            .mul(toDecimal(parseFrenchDecimal(qty), "quantité"))
            .round();
          v.montant_ttc = total.toFixed().replace(".", ",");
        } else if (price) noQuantity++;
      }
    } catch (e) {
      errors.push({ line, message: (e as Error).message });
    }
    lines.push(outCols.map((c) => cell(v[c] ?? "")).join(";"));
  });
  if (afterMidnight)
    warnings.push({
      line: 1,
      message: `${pluriel(afterMidnight, "ligne vendue entre minuit et 5 h rattachée", "lignes vendues entre minuit et 5 h rattachées")} à la soirée de la veille.`,
    });
  if (noQuantity)
    warnings.push({
      line: 1,
      message: `${pluriel(noQuantity, "ligne")} sans quantité : prix compté une seule fois.`,
    });
  if (m.amountMode === "unit_price" && m.columns.montant_ht) {
    // Le HT du fichier serait unitaire : il n'est pas repris (le HT est recalculé depuis le TTC par l'import).
    warnings.push({
      line: 1,
      message: "Montant HT du fichier non repris en mode prix unitaire : le HT est recalculé depuis le TTC.",
    });
  }
  if (m.fixedVatRate)
    warnings.push({
      line: 1,
      message: `Taux de TVA unique de ${m.fixedVatRate.replace(".", ",")} % appliqué à toutes les lignes (choix de l'utilisateur).`,
    });
  return { content: lines.join("\n") + "\n", errors, warnings, rows: parsed.data.length };
}

/** Lecture d'une association enregistrée (JSON) avec contrôle des clés : une valeur inattendue est ignorée. */
export function readMapping(raw: unknown): SalesMapping | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const cols = (o.columns && typeof o.columns === "object" ? o.columns : {}) as Record<string, unknown>;
  const columns: Partial<Record<MappingTarget, string>> = {};
  for (const [k, v] of Object.entries(cols))
    if (TARGET_KEYS.has(k) && typeof v === "string" && v.trim()) columns[k as MappingTarget] = v.slice(0, 200);
  const fixed =
    typeof o.fixedVatRate === "string" && (VAT_RATES as readonly string[]).includes(o.fixedVatRate)
      ? o.fixedVatRate
      : null;
  return { columns, amountMode: o.amountMode === "unit_price" ? "unit_price" : "line_total", fixedVatRate: fixed };
}
