/**
 * Import des ventes depuis Excel (.xlsx), v0.657.0 (demande du porteur du 20/12/2026 : « Import des ventes que CSV ? pdf,
 * excel etc ? »). Le classeur est ramené à un CSV « ; » puis suit exactement le chemin d'un import CSV (détection du
 * format ALTAIR, profil de colonnes de la caisse, contrôles TVA, doublons). Dates Excel et nombres sont lus « typés »
 * (`readXlsxSheets(…, { typed: true })`) : une date devient JJ/MM/AAAA, un montant garde l'écriture qu'Excel affiche.
 * Les exports « Synthèse » de Cashpad (totaux par mois) ne passent pas ici : ils vont dans l'historique mensuel.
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

/** Classeur Excel → texte CSV « ; » (UTF-8), prêt pour l'import des ventes. */
export function salesXlsxToCsv(bytes: Uint8Array): string {
  return salesSheet(bytes)
    .rows.map((r) => r.map(csvCell).join(";"))
    .join("\n");
}
