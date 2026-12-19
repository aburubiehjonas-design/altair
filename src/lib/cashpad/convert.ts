/**
 * Conversion d'une clôture Cashpad en fichier de ventes ALTAIR v2 (v0.634.11). Le fichier passe ensuite par exactement les
 * mêmes contrôles qu'un import à la main (TVA connue, TTC = HT + TVA, paiements = total du ticket, doublons) : la caisse
 * branchée et l'import de fichier alimentent les mêmes ventes, donc le planning (masse salariale / CA), les stocks
 * (consommation théorique par fiche technique), les serveurs, le bénéfice et la Finance sans rien de plus.
 *
 * Règles (aucune hypothèse cachée) :
 * - ticket annulé : ignoré (compté à part) ;
 * - lignes du ticket gardées si leur total TTC égale le total du ticket au centime (montant de ligne lu comme total
 *   de la ligne, sinon comme prix unitaire × quantité) ; sinon le ticket est importé par taux de TVA, depuis le
 *   récapitulatif de TVA du ticket (chiffre d'affaires exact, détail des produits indisponible) ;
 * - paiements gardés seulement si leur somme égale le total du ticket au centime ;
 * - taux de TVA ramené à 20, 10, 5,5, 2,1 ou 0 (l'API peut l'écrire 10, 0,1 ou 1000) ; sinon le ticket est refusé.
 */
import { D } from "@/lib/finance";
import { toEuros, type AmountUnit, type CashpadArchive, type CashpadReceipt, type CashpadTax } from "./client";

const KNOWN_RATES = ["20", "10", "5.5", "2.1", "0"];

/** Taux renvoyé par Cashpad → taux en pour cent connu, ou null. */
export function normalizeRate(raw: string | null): string | null {
  if (raw === null) return null;
  const r = new D(raw);
  for (const c of [r, r.mul(100), r.div(100)]) {
    const s = c.toDecimalPlaces(3).toFixed();
    const k = KNOWN_RATES.find((x) => new D(x).eq(s));
    if (k) return k;
  }
  return null;
}

/** Date et heure de Paris d'une date Cashpad (ISO avec fuseau, ou heure locale sans fuseau, prise telle quelle). */
export function parisDateTime(raw: string | null): { date: string; time: string } | null {
  if (!raw) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(\.\d+)?)?$/.exec(raw.trim());
  if (local) return { date: local[1]!, time: local[2]! };
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(t));
  const g = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

const CHANNELS: [RegExp, string][] = [
  [/emporter|take ?away|a emporter|vae/, "à emporter"],
  [/livraison|delivery|deliveroo|uber|just ?eat/, "livraison"],
  [/click/, "click and collect"],
  [/sur place|salle|place|dine|terrasse|comptoir|bar/, "sur place"],
];
const channelOf = (mode: string | null) => {
  if (!mode) return "";
  const k = mode
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return CHANNELS.find(([re]) => re.test(k))?.[1] ?? "autre";
};

const HEADERS = [
  "type_ligne",
  "date",
  "heure",
  "reference",
  "ligne",
  "canal",
  "serveur",
  "table",
  "produit",
  "code_article",
  "quantite",
  "montant_ttc",
  "taux_tva",
  "couverts",
  "mode_paiement",
] as const;
type Cell = Partial<Record<(typeof HEADERS)[number], string>>;
const cell = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const fr = (d: D) => d.toFixed(2).replace(".", ",");

export interface ConvertResult {
  /** Contenu CSV au format ALTAIR v2, ou null si aucun ticket à importer. */
  csv: string | null;
  tickets: number;
  cancelled: number;
  /** Tickets importés sans le détail des produits (récapitulatif de TVA). */
  summarized: number;
  /** Tickets refusés, avec la raison (en français). */
  refused: string[];
  totalTtc: D;
}

export function archiveToCsv(archive: CashpadArchive, unit: AmountUnit): ConvertResult {
  const eur = (raw: string) => toEuros(raw, unit);
  const day = parisDateTime(archive.beginsAt)?.date ?? null;
  const lines: Cell[] = [];
  let tickets = 0,
    cancelled = 0,
    summarized = 0,
    total = new D(0);
  const refused: string[] = [];
  for (const r of archive.receipts) {
    if (r.cancelled) {
      cancelled++;
      continue;
    }
    const out = receiptLines(r, eur, day);
    if ("error" in out) {
      refused.push(`Ticket ${r.ref} : ${out.error}`);
      continue;
    }
    tickets++;
    if (out.summarized) summarized++;
    total = total.plus(out.total);
    lines.push(...out.lines);
  }
  const csv = lines.length
    ? [HEADERS.join(";"), ...lines.map((l) => HEADERS.map((h) => cell(l[h] ?? "")).join(";"))].join("\n") + "\n"
    : null;
  return { csv, tickets, cancelled, summarized, refused, totalTtc: total };
}

function receiptLines(
  r: CashpadReceipt,
  eur: (raw: string) => D,
  closureDay: string | null,
): { lines: Cell[]; summarized: boolean; total: D } | { error: string } {
  const when = parisDateTime(r.closedAt);
  const date = closureDay ?? when?.date;
  if (!date) return { error: "date de vente absente." };
  if (r.totalWithTaxes === null) return { error: "total du ticket absent." };
  const total = eur(r.totalWithTaxes);
  const base: Cell = {
    date,
    heure: when?.time ?? "",
    reference: `CP-${r.ref}`,
    canal: channelOf(r.mode),
    serveur: r.server ?? "",
    table: r.table ?? "",
  };
  const articles = itemLines(r, eur, total, base);
  let lines: Cell[];
  let summarized = false;
  if (articles) lines = articles;
  else {
    const byRate = taxLines(r.taxes, eur, base);
    if ("error" in byRate) return byRate;
    if (!byRate.total.eq(total))
      return { error: `récapitulatif de TVA (${fr(byRate.total)} €) différent du total (${fr(total)} €).` };
    lines = byRate.lines;
    summarized = true;
  }
  if (!lines.length) return { error: "aucune ligne vendue." };
  if (r.seats !== null && r.seats >= 0) lines[0] = { ...lines[0], couverts: String(r.seats) };
  const pays = r.payments.map((p) => ({ method: p.method, amount: eur(p.amount) }));
  const paid = pays.reduce((s, p) => s.plus(p.amount), new D(0));
  if (pays.length && paid.eq(total))
    for (const p of pays)
      lines.push({
        type_ligne: "paiement",
        date,
        reference: base.reference,
        montant_ttc: fr(p.amount),
        mode_paiement: p.method,
      });
  return { lines, summarized, total };
}

/** Lignes produit si leur somme égale le total du ticket, sinon null. Une ligne à plusieurs taux est découpée par taux. */
function itemLines(r: CashpadReceipt, eur: (raw: string) => D, total: D, base: Cell): Cell[] | null {
  if (!r.items.length) return null;
  for (const mode of ["line", "unit"] as const) {
    const out: Cell[] = [];
    let sum = new D(0);
    let ok = true;
    r.items.forEach((it, i) => {
      if (!ok) return;
      const qty = it.quantity !== null ? new D(it.quantity) : new D(1);
      const price = mode === "line" ? it.finalPrice : (it.unitPrice ?? it.finalPrice);
      if (price === null) {
        ok = false;
        return;
      }
      const lineTtc = mode === "line" ? eur(price) : eur(price).mul(qty).toDecimalPlaces(2);
      const common: Cell = {
        ...base,
        type_ligne: "article",
        produit: it.product ?? "Article Cashpad",
        code_article: it.productCode ?? "",
        quantite: qty.isZero() ? "" : qty.toDecimalPlaces(3).toFixed(),
      };
      const rated = it.taxes.filter((t) => t.withTaxes !== null);
      if (rated.length > 1) {
        // Menu ou formule à plusieurs taux : une ligne par taux, au montant TTC de chaque taux.
        let part = new D(0);
        rated.forEach((t, j) => {
          const rate = normalizeRate(t.rate);
          if (!rate) ok = false;
          const ttc = eur(t.withTaxes!);
          part = part.plus(ttc);
          out.push({ ...common, ligne: `${i + 1}.${j + 1}`, montant_ttc: fr(ttc), taux_tva: rate ?? "" });
        });
        if (!part.eq(lineTtc)) ok = false;
        sum = sum.plus(part);
        return;
      }
      const rate = normalizeRate(it.taxes[0]?.rate ?? null) ?? singleReceiptRate(r.taxes);
      if (!rate) {
        ok = false;
        return;
      }
      sum = sum.plus(lineTtc);
      out.push({ ...common, ligne: String(i + 1), montant_ttc: fr(lineTtc), taux_tva: rate });
    });
    if (ok && sum.eq(total)) return out;
  }
  return null;
}

/** Ticket d'un seul taux : ce taux vaut pour toutes ses lignes. */
function singleReceiptRate(taxes: CashpadTax[]): string | null {
  const rates = [...new Set(taxes.map((t) => normalizeRate(t.rate)))];
  return rates.length === 1 ? rates[0]! : null;
}

function taxLines(
  taxes: CashpadTax[],
  eur: (raw: string) => D,
  base: Cell,
): { lines: Cell[]; total: D } | { error: string } {
  const lines: Cell[] = [];
  let total = new D(0);
  for (const [i, t] of taxes.entries()) {
    const rate = normalizeRate(t.rate);
    if (!rate) return { error: `taux de TVA inconnu (${t.rate ?? "absent"}).` };
    if (t.withTaxes === null) return { error: "montant TTC absent du récapitulatif de TVA." };
    const ttc = eur(t.withTaxes);
    total = total.plus(ttc);
    lines.push({
      ...base,
      type_ligne: "article",
      ligne: `T${i + 1}`,
      produit: "Ticket (détail des produits indisponible)",
      montant_ttc: fr(ttc),
      taux_tva: rate,
    });
  }
  if (!lines.length) return { error: "ni lignes ni récapitulatif de TVA." };
  return { lines, total };
}
