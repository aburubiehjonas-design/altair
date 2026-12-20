/**
 * Exports Excel « … - Synthèse » du back-office Cashpad (v0.657.0, demande du porteur du 20/12/2026 : les établissements
 * importent eux-mêmes leurs exports en attendant l'API). Quatre rapports reconnus, lus seulement dans leurs onglets
 * « par date » regroupés par mois :
 *  - « Chiffre d'affaire - Synthèse » → onglet « Chiffre d'affaire par date » : CA, tickets, couverts du mois ;
 *  - « Ventes produits - Synthèse » → « Ventes par produit par date » et « … par categorie de produit par date » ;
 *  - « TVA » → « Répartition des taux de TVA par date » : HT, TVA et TTC par taux ;
 *  - « Règlements - Synthèse » → « Cumul des montants par methode de paiement » par mois : encaissé par moyen.
 * Ce sont des totaux mensuels (ni ticket ni ligne de vente) : ils vont dans un historique à part (`sales_month_history`),
 * jamais dans `sales_entries`, pour ne pas compter deux fois les ventes lues par l'API.
 *
 * Disposition commune (relevée sur de vrais exports le 20/12/2026, aucun chiffre gardé) : titre en A1, bloc de 9 lignes
 * (nom du rapport, établissement, « Regroupement : … », « Période … », filtres, « TTC/HT : HT|TTC »), puis l'en-tête
 * (ligne 12) et, pour les tableaux en groupes de colonnes (un mois, un taux ou un moyen par groupe), une sous-ligne
 * « Quantité / CA », « Quantité / Montant » ou « TTC / HT / Taxes ». Dernière ligne « Total » ignorée.
 */
import { D } from "@/lib/finance";
import { normalizeLabel, PriceListError } from "./price-list";

export class CashpadSyntheseError extends PriceListError {}

type Sheet = { name: string; rows: string[][] };
export type HistoryKind = "total" | "vat" | "category" | "product" | "payment";

/** Une ligne d'historique : un mois, un objet (taux, catégorie, produit, moyen de paiement). Montants en chaînes décimales. */
export interface HistoryRow {
  month: string; // AAAA-MM-01
  kind: HistoryKind;
  category: string; // "" si sans objet
  label: string; // "" pour le total du mois
  quantity: string | null;
  amountHt: string | null;
  vat: string | null;
  amountTtc: string | null;
  tickets: number | null;
  covers: number | null;
}

export interface CashpadSynthese {
  /** Rapport reconnu, pour le message (« Chiffre d'affaire », « Ventes produits », « TVA », « Règlements »). */
  reports: string[];
  /** « HT » ou « TTC » : base des montants de CA choisie à l'export. */
  basis: "HT" | "TTC";
  period: string | null;
  rows: HistoryRow[];
}

const cell = (r: string[] | undefined, i: number) => (r?.[i] ?? "").trim();
const norm = (s: string) => normalizeLabel(s).replace(/ /g, "_");
const MAX_ROWS = 20_000;

/** Bloc de titres d'un onglet Cashpad : les 11 premières lignes, une cellule chacune. */
function header(rows: string[][]) {
  const lines = rows.slice(0, 11).map((r) => cell(r, 0));
  const get = (re: RegExp) => lines.map((l) => re.exec(l)?.[1]?.trim() ?? null).find((v) => v) ?? null;
  return {
    title: lines[0] ?? "",
    grouping: get(/^Regroupement\s*:\s*(.+)$/i),
    basis: get(/^TTC\/HT\s*:\s*(.+)$/i),
    period: lines.find((l) => /^Période\b/i.test(l)) ?? null,
  };
}

/** Vrai si le classeur est un rapport « Synthèse » de Cashpad (bloc « Regroupement : » et « TTC/HT : »). */
export function isCashpadSynthese(sheets: Sheet[]): boolean {
  return sheets.some((sh) => {
    const h = header(sh.rows);
    return !!h.grouping && !!h.basis;
  });
}

/** Mois d'une cellule date « JJ/MM/AAAA [HH:MM:SS] » ; une heure du soir (décalage de fuseau) compte pour le lendemain. */
export function monthOf(raw: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):\d{2}(?::\d{2})?)?$/.exec(raw.trim());
  if (!m) return null;
  const t = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  if (Number(m[4] ?? 0) >= 12) t.setUTCDate(t.getUTCDate() + 1);
  if (t.getUTCDate() !== 1) return null; // regroupement par mois : toujours le 1er du mois
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** Montant ou quantité : décimal exact (au plus 4 décimales), vide → null. */
function num(raw: string): string | null {
  const s = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new CashpadSyntheseError(`Nombre illisible « ${raw} » dans l'export Cashpad.`);
  return new D(s).toDecimalPlaces(4).toFixed();
}
function int(raw: string): number | null {
  const v = num(raw);
  if (v === null) return null;
  if (!/^-?\d+$/.test(v)) throw new CashpadSyntheseError(`Nombre entier attendu, « ${raw} » trouvé.`);
  return Number(v);
}

/** Ligne d'en-tête : première ligne, après le bloc de titres, qui a au moins deux cellules remplies. */
function tableStart(rows: string[][]): number {
  for (let i = 1; i < rows.length; i++) {
    const filled = (rows[i] ?? []).filter((c) => c.trim() !== "").length;
    if (filled >= 2) return i;
  }
  return -1;
}
/** Sous-en-tête juste sous l'en-tête (lignes vides sautées), s'il ne contient que des libellés connus. */
function subHeader(rows: string[][], from: number): { row: string[]; index: number } | null {
  for (let i = from + 1; i < Math.min(rows.length, from + 4); i++) {
    const r = rows[i] ?? [];
    const filled = r.filter((c) => c.trim() !== "");
    if (!filled.length) continue;
    const known = filled.every((c) => /^(quantit[eé]|quantity|ca|montant|ttc|ht|taxes)$/i.test(c.trim()));
    return known ? { row: r, index: i } : null;
  }
  return null;
}
/** Groupes de colonnes : un libellé dans l'en-tête, ses sous-colonnes jusqu'au libellé suivant. */
function groups(head: string[], sub: string[], first: number) {
  const starts: number[] = [];
  for (let j = first; j < Math.max(head.length, sub.length); j++) if (cell(head, j)) starts.push(j);
  return starts.map((s, k) => {
    const end = starts[k + 1] ?? Math.max(head.length, sub.length);
    const cols: Record<string, number> = {};
    for (let j = s; j < end; j++) {
      const n = norm(cell(sub, j));
      if (n) cols[n === "quantity" ? "quantite" : n === "montant" ? "ca" : n] = j;
    }
    return { label: cell(head, s), cols };
  });
}
const isTotal = (r: string[]) => /^total$/i.test(cell(r, 0)) || /^total$/i.test(cell(r, 1));

function needMonthly(h: ReturnType<typeof header>, report: string) {
  if (!/mois/i.test(h.grouping ?? ""))
    throw new CashpadSyntheseError(
      `Export « ${report} » sans regroupement par mois : dans Cashpad, choisissez « Regroupement : Par mois » avant d'exporter.`,
    );
}
function amountOf(basis: "HT" | "TTC", v: string | null) {
  return basis === "HT" ? { amountHt: v, amountTtc: null } : { amountHt: null, amountTtc: v };
}
const empty = { quantity: null, amountHt: null, vat: null, amountTtc: null, tickets: null, covers: null };

function readRevenue(rows: string[][], basis: "HT" | "TTC", out: HistoryRow[]) {
  const h = tableStart(rows);
  const head = (rows[h] ?? []).map(norm);
  const col = (...names: string[]) => head.findIndex((x) => names.includes(x));
  const [cDate, cCa, cCovers, cTickets] = [col("date"), col("ca"), col("nb_couverts"), col("nb_tickets")];
  if (cDate < 0 || cCa < 0)
    throw new CashpadSyntheseError("Onglet « Chiffre d'affaire par date » : colonnes Date et CA attendues.");
  for (const r of rows.slice(h + 1)) {
    if (isTotal(r)) continue;
    const month = monthOf(cell(r, cDate));
    if (!month) continue;
    out.push({
      ...empty,
      month,
      kind: "total",
      category: "",
      label: "",
      ...amountOf(basis, num(cell(r, cCa))),
      tickets: cTickets >= 0 ? int(cell(r, cTickets)) : null,
      covers: cCovers >= 0 ? int(cell(r, cCovers)) : null,
    });
  }
}

/** Tableau « une ligne par mois, un groupe de colonnes par objet » (catégories, taux de TVA, moyens de paiement). */
function readMonthRows(rows: string[][], basis: "HT" | "TTC", kind: "category" | "vat" | "payment", out: HistoryRow[]) {
  const h = tableStart(rows);
  const sub = subHeader(rows, h);
  if (!sub)
    throw new CashpadSyntheseError("Export Cashpad : sous-en-tête (Quantité, CA ou TTC, HT, Taxes) introuvable.");
  for (const g of groups(rows[h] ?? [], sub.row, 1)) {
    for (const r of rows.slice(sub.index + 1)) {
      if (isTotal(r)) continue;
      const month = monthOf(cell(r, 0));
      if (!month) continue;
      const v = (k: string) => (g.cols[k] !== undefined ? num(cell(r, g.cols[k]!)) : null);
      const row: HistoryRow =
        kind === "vat"
          ? {
              ...empty,
              month,
              kind,
              category: "",
              label: rateLabel(g.label),
              amountHt: v("ht"),
              vat: v("taxes"),
              amountTtc: v("ttc"),
            }
          : kind === "payment"
            ? // Un règlement est de l'argent encaissé : toujours TTC, quel que soit le choix HT/TTC de l'export.
              { ...empty, month, kind, category: "", label: g.label, quantity: v("quantite"), amountTtc: v("ca") }
            : {
                ...empty,
                month,
                kind,
                category: g.label,
                label: "",
                quantity: v("quantite"),
                ...amountOf(basis, v("ca")),
              };
      if (row.quantity === null && row.amountHt === null && row.amountTtc === null && row.vat === null) continue;
      out.push(row);
    }
  }
}

/** « 5.5 », « 5,5 % », « 10 » → « 5.5 », « 10 », « 20 » (libellé du taux). */
function rateLabel(raw: string): string {
  const v = num(raw.replace("%", ""));
  if (v === null) throw new CashpadSyntheseError(`Taux de TVA illisible « ${raw} ».`);
  return new D(v).toFixed();
}

/** « Ventes par produit par date » : une ligne par produit, un groupe Quantité/Montant par mois. */
function readProducts(rows: string[][], basis: "HT" | "TTC", out: HistoryRow[]) {
  const h = tableStart(rows);
  const head = rows[h] ?? [];
  const sub = subHeader(rows, h);
  if (!sub || norm(cell(head, 1)) !== "produit")
    throw new CashpadSyntheseError("Onglet « Ventes par produit par date » : colonnes Catégorie et Produit attendues.");
  const months = groups(head, sub.row, 2).map((g) => ({ ...g, month: monthOf(g.label) }));
  if (months.some((m) => !m.month))
    throw new CashpadSyntheseError(
      "Onglet « Ventes par produit par date » : un mois n'a pas pu être lu dans l'en-tête.",
    );
  for (const r of rows.slice(sub.index + 1)) {
    if (isTotal(r) || !cell(r, 1)) continue;
    for (const m of months) {
      const q = m.cols.quantite !== undefined ? num(cell(r, m.cols.quantite)) : null;
      const a = m.cols.ca !== undefined ? num(cell(r, m.cols.ca)) : null;
      if (q === null && a === null) continue;
      out.push({
        ...empty,
        month: m.month!,
        kind: "product",
        category: cell(r, 0),
        label: cell(r, 1),
        quantity: q,
        ...amountOf(basis, a),
      });
    }
  }
}

const REPORTS: {
  test: RegExp;
  report: string;
  read: (rows: string[][], b: "HT" | "TTC", out: HistoryRow[]) => void;
}[] = [
  { test: /^chiffre d affaire par date$/, report: "Chiffre d'affaire", read: readRevenue },
  { test: /^ventes par produit par date$/, report: "Ventes produits", read: readProducts },
  {
    test: /^ventes par categorie de produit par date$/,
    report: "Ventes produits",
    read: (r, b, o) => readMonthRows(r, b, "category", o),
  },
  { test: /^repartition des taux de tva par date$/, report: "TVA", read: (r, b, o) => readMonthRows(r, b, "vat", o) },
  {
    test: /^cumul des montants par methode de paiement par date$/,
    report: "Règlements",
    read: (r, b, o) => readMonthRows(r, b, "payment", o),
  },
];

/** Lit un classeur « Synthèse » Cashpad. Erreur claire si aucun onglet mensuel reconnu. */
export function readCashpadSynthese(sheets: Sheet[]): CashpadSynthese {
  const rows: HistoryRow[] = [];
  const reports = new Set<string>();
  let basis: "HT" | "TTC" | null = null,
    period: string | null = null,
    unmonthly: string | null = null;
  for (const sh of sheets) {
    const h = header(sh.rows);
    const title = normalizeLabel(h.title);
    const def = REPORTS.find((x) => x.test.test(title));
    if (!def) continue;
    // Onglet « par date » sans regroupement par mois (par jour, par semaine) : refusé avec un conseil s'il est seul.
    if (!/mois/i.test(h.grouping ?? "")) {
      unmonthly ??= def.report;
      continue;
    }
    needMonthly(h, def.report);
    const b = /ttc/i.test(h.basis ?? "") ? "TTC" : "HT";
    if (basis && b !== basis && def.report !== "Règlements")
      throw new CashpadSyntheseError(
        "Export Cashpad mélangeant HT et TTC : exportez tous les onglets avec le même choix.",
      );
    if (def.report !== "Règlements") basis = b;
    period ??= h.period;
    def.read(sh.rows, b, rows);
    reports.add(def.report);
    if (rows.length > MAX_ROWS)
      throw new CashpadSyntheseError("Export Cashpad trop long : exportez une période plus courte.");
  }
  if (!rows.length) {
    if (unmonthly) needMonthly({ title: "", grouping: null, basis: null, period: null }, unmonthly);
    throw new CashpadSyntheseError(
      "Export Cashpad reconnu, mais sans onglet mensuel lisible (Chiffre d'affaire, Ventes produits, TVA ou Règlements par date).",
    );
  }
  return { reports: [...reports], basis: basis ?? "HT", period, rows };
}
