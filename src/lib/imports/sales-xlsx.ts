/**
 * Import des ventes depuis Excel (.xlsx), v0.650.1 (demande du porteur du 20/12/2026 : « Import des ventes que CSV ? pdf,
 * excel etc ? »). Le classeur est ramené à un CSV « ; » puis suit exactement le chemin d'un import CSV (détection du
 * format ALTAIR, profil de colonnes de la caisse, contrôles TVA, doublons). Dates Excel et nombres sont lus « typés »
 * (`readXlsxSheets(…, { typed: true })`) : une date devient JJ/MM/AAAA, un montant garde l'écriture qu'Excel affiche.
 */
import { PriceListError, readXlsxSheets } from "./price-list";

export class SalesXlsxError extends PriceListError {}

const csvCell = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Lignes d'une feuille sans les lignes vides du début et de la fin, colonnes vides de droite retirées. */
function trimRows(rows: string[][]): string[][] {
  const filled = (r: string[]) => r.some((c) => c.trim() !== "");
  let a = 0,
    b = rows.length;
  while (a < b && !filled(rows[a]!)) a++;
  while (b > a && !filled(rows[b - 1]!)) b--;
  const out = rows.slice(a, b);
  const width = Math.max(0, ...out.map((r) => r.reduce((w, c, i) => (c.trim() ? i + 1 : w), 0)));
  return out.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

/**
 * Feuille de ventes du classeur : la première qui a au moins une ligne d'en-tête et une ligne de données (au moins
 * deux cellules remplies chacune). Un export en plusieurs onglets dont le premier n'est qu'un titre reste lisible.
 */
export function salesSheet(bytes: Uint8Array): { name: string; rows: string[][] } {
  const sheets = readXlsxSheets(bytes, { typed: true });
  if (sheets.some((sh) => isCashpadSummary(sh.rows))) throw new SalesXlsxError(CASHPAD_SUMMARY);
  const wide = (r: string[]) => r.filter((c) => c.trim() !== "").length >= 2;
  for (const sh of sheets) {
    const all = trimRows(sh.rows);
    // Lignes de titre d'une seule cellule au-dessus du tableau (nom du rapport, période…) : retirées.
    const start = all.findIndex(wide);
    if (start < 0) continue;
    const rows = trimRows(all.slice(start));
    if (rows.filter(wide).length >= 2) return { name: sh.name, rows };
  }
  throw new SalesXlsxError(
    "Aucune feuille de ventes dans ce fichier Excel (il faut une ligne d'en-tête et des lignes).",
  );
}

/**
 * Rapport « Chiffre d'affaire - Synthèse » du back-office Cashpad (titres « Regroupement : … », « TTC/HT : … ») : des
 * totaux par mois, sans ticket ni TVA. Le transformer en ventes inventerait la TVA et doublerait les ventes lues par
 * l'API : il est refusé avec une explication.
 */
const CASHPAD_SUMMARY =
  "Ce fichier est la « Synthèse » du chiffre d'affaires Cashpad : des totaux par mois, sans tickets ni TVA. Il ne peut pas devenir des ventes. Importez plutôt l'export des ventes détaillées, ou reliez Cashpad dans Ventes › Caisse Cashpad pour que les ventes arrivent seules.";
function isCashpadSummary(rows: string[][]): boolean {
  const first = rows.slice(0, 15).map((r) => (r[0] ?? "").trim());
  return first.some((c) => /^Regroupement\s*:/i.test(c)) && first.some((c) => /^TTC\/HT\s*:/i.test(c));
}

/** Classeur Excel → texte CSV « ; » (UTF-8), prêt pour l'import des ventes. */
export function salesXlsxToCsv(bytes: Uint8Array): string {
  return salesSheet(bytes)
    .rows.map((r) => r.map(csvCell).join(";"))
    .join("\n");
}
