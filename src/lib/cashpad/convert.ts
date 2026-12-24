/**
 * Conversion d'une clôture Cashpad en fichier de ventes ALTAIR v2 (v0.635.2, revue v0.799.0 sur la documentation
 * officielle de Cashpad). Le fichier passe ensuite par exactement les mêmes contrôles qu'un import à la main (TVA connue,
 * TTC = HT + TVA, paiements = total du ticket, doublons) : la caisse branchée et l'import de fichier alimentent les mêmes
 * ventes, donc le planning (masse salariale / CA), les stocks (consommation théorique par fiche technique), les serveurs,
 * le bénéfice et la Finance sans rien de plus.
 *
 * Règles (aucune hypothèse cachée) :
 * - montants, quantités et taux arrivent multipliés par 1 000 (doc Cashpad, « Format ») ;
 * - ticket annulé : ignoré (compté à part) ; repas du personnel (`staff`) : hors chiffre d'affaires, comme chez Cashpad
 *   (compté à part) ;
 * - formule : son prix est réparti sur les plats qui la composent, au prorata de leur valeur hors formule
 *   (`menu_value_incl_taxes`), au centime près, chaque plat gardant son taux de TVA ;
 * - remise sur tout le ticket : quand les lignes dépassent le total du ticket et que Cashpad indique une remise (ou un
 *   ticket offert), l'écart est réparti sur les lignes au prorata de leur montant, au centime près ;
 * - lignes du ticket gardées si leur total TTC égale alors le total du ticket au centime (montant de ligne lu comme total
 *   de la ligne, sinon comme prix unitaire × quantité) ; sinon le ticket est importé par taux de TVA, depuis le
 *   récapitulatif de TVA du ticket (chiffre d'affaires exact, détail des produits indisponible) ;
 * - paiements gardés seulement si leur somme égale le total du ticket au centime ;
 * - taux de TVA ramené à 20, 10, 5,5, 2,1 ou 0 % ; sinon le ticket est refusé.
 */
import { D } from "@/lib/finance";
import {
  fromCashpad,
  toEuros,
  type CashpadArchive,
  type CashpadItem,
  type CashpadReceipt,
  type CashpadTax,
} from "./client";

const KNOWN_RATES = ["20", "10", "5.5", "2.1", "0"];

/** Taux renvoyé par Cashpad (fraction × 1 000 : 55 = 5,5 %, 100 = 10 %, 200 = 20 %) → taux en pour cent connu, ou null. */
export function normalizeRate(raw: string | null): string | null {
  if (raw === null) return null;
  const pct = new D(raw).div(10);
  return KNOWN_RATES.find((x) => new D(x).eq(pct)) ?? null;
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
/** Longueurs acceptées par l'import des ventes : un nom de table trop long faisait refuser toute la clôture (C19-056). */
const clip = (v: string, max: number) => v.slice(0, max).trim();
const cell = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const fr = (d: D) => d.toFixed(2).replace(".", ",");

export interface ConvertResult {
  /** Contenu CSV au format ALTAIR v2, ou null si aucun ticket à importer. */
  csv: string | null;
  tickets: number;
  cancelled: number;
  /** Repas du personnel, hors chiffre d'affaires. */
  staff: number;
  /** Tickets importés sans le détail des produits (récapitulatif de TVA). */
  summarized: number;
  /** Tickets dont une formule ou une remise a été répartie sur les plats. */
  spread: number;
  /** Tickets dont les paiements ne tombent pas sur le total (pourboire, avoir…) : le moyen de paiement n'est pas gardé. */
  unpaid: number;
  /** Tickets déjà dans les ventes d'ALTAIR au même montant : laissés tels quels. */
  known: number;
  knownTtc: D;
  /** Tickets refusés, avec la raison (en français). */
  refused: string[];
  totalTtc: D;
}

/** Clé d'un ticket déjà enregistré : jour de vente et numéro. */
export const ticketKey = (date: string, ref: string) => `${date}|${ref}`;
export const cashpadRef = (ref: string) => `CP-${ref}`;

/** `existing` : tickets déjà dans les ventes (clé `ticketKey`, total TTC), pour relire une clôture sans rien doubler. */
export function archiveToCsv(
  archive: CashpadArchive,
  existing: ReadonlyMap<string, string> = new Map(),
): ConvertResult {
  const day = parisDateTime(archive.beginsAt)?.date ?? null;
  const lines: Cell[] = [];
  let tickets = 0,
    cancelled = 0,
    staff = 0,
    summarized = 0,
    spread = 0,
    unpaid = 0,
    known = 0,
    knownTtc = new D(0),
    total = new D(0);
  const refused: string[] = [];
  for (const r of archive.receipts) {
    if (r.cancelled) {
      cancelled++;
      continue;
    }
    if (r.staff) {
      staff++;
      continue;
    }
    // Ticket ouvert puis refermé sans rien vendre : ni une vente, ni un refus (C19-059).
    if (isEmpty(r)) continue;
    const out = receiptLines(r, day);
    if ("error" in out) {
      refused.push(`Ticket ${r.ref} : ${out.error}`);
      continue;
    }
    const before = existing.get(ticketKey(out.date, cashpadRef(r.ref)));
    if (before !== undefined) {
      if (new D(before).eq(out.total)) {
        known++;
        knownTtc = knownTtc.plus(out.total);
      } else
        refused.push(
          `Ticket ${r.ref} : déjà dans vos ventes pour ${fr(new D(before))} €, Cashpad dit ${fr(out.total)} €.`,
        );
      continue;
    }
    tickets++;
    if (out.unpaid) unpaid++;
    if (out.summarized) summarized++;
    if (out.spread) spread++;
    total = total.plus(out.total);
    lines.push(...out.lines);
  }
  const csv = lines.length
    ? [HEADERS.join(";"), ...lines.map((l) => HEADERS.map((h) => cell(l[h] ?? "")).join(";"))].join("\n") + "\n"
    : null;
  return { csv, tickets, cancelled, staff, summarized, spread, unpaid, known, knownTtc, refused, totalTtc: total };
}

const isEmpty = (r: CashpadReceipt) =>
  !r.items.length &&
  !r.payments.length &&
  (r.totalWithTaxes === null || new D(r.totalWithTaxes).isZero()) &&
  r.taxes.every((t) => t.withTaxes === null || new D(t.withTaxes).isZero());

function receiptLines(
  r: CashpadReceipt,
  closureDay: string | null,
):
  { lines: Cell[]; date: string; summarized: boolean; spread: boolean; unpaid: boolean; total: D } | { error: string } {
  const when = parisDateTime(r.closedAt);
  const date = closureDay ?? when?.date;
  if (!date) return { error: "date de vente absente." };
  if (r.totalWithTaxes === null) return { error: "total du ticket absent." };
  const total = toEuros(r.totalWithTaxes);
  const base: Cell = {
    date,
    heure: when?.time ?? "",
    reference: cashpadRef(r.ref),
    canal: channelOf(r.mode),
    serveur: clip(r.server ?? "", 80),
    table: clip(r.table ?? "", 20),
  };
  const articles = itemLines(r, total, base);
  let lines: Cell[];
  let summarized = false;
  let spread = false;
  if (articles) ({ lines, spread } = articles);
  else {
    const byRate = taxLines(r.taxes, base);
    if ("error" in byRate) return byRate;
    if (!byRate.total.eq(total))
      return { error: `récapitulatif de TVA (${fr(byRate.total)} €) différent du total (${fr(total)} €).` };
    lines = byRate.lines;
    summarized = true;
  }
  if (!lines.length) return { error: "aucune ligne vendue." };
  if (r.seats !== null && r.seats >= 0) lines[0] = { ...lines[0], couverts: String(r.seats) };
  const pays = r.payments.map((p) => ({ method: p.method, amount: toEuros(p.amount) }));
  const paid = pays.reduce((s, p) => s.plus(p.amount), new D(0));
  const kept = pays.length > 0 && paid.eq(total);
  if (kept)
    for (const p of pays)
      lines.push({
        type_ligne: "paiement",
        date,
        reference: base.reference,
        montant_ttc: fr(p.amount),
        mode_paiement: p.method,
      });
  return { lines, date, summarized, spread, unpaid: pays.length > 0 && !kept, total };
}

/**
 * Répartit `amount` (en euros) selon `weights`, au centime, la somme tombant juste (plus forts restes). Poids tous nuls :
 * parts égales.
 */
export function allocateCents(amount: D, weights: D[]): D[] {
  if (!weights.length) return [];
  const w = weights.map((x) => (x.isNegative() ? new D(0) : x));
  const sumW = w.reduce((s, x) => s.plus(x), new D(0));
  const ws = sumW.isZero() ? w.map(() => new D(1)) : w;
  const totalW = sumW.isZero() ? new D(ws.length) : sumW;
  const cents = amount.mul(100).toDecimalPlaces(0);
  const exact = ws.map((x) => cents.mul(x).div(totalW));
  const floor = exact.map((x) => x.floor());
  let left = cents.minus(floor.reduce((s, x) => s.plus(x), new D(0))).toNumber();
  const order = exact.map((x, i) => ({ i, rest: x.minus(floor[i]!) })).sort((a, b) => b.rest.cmp(a.rest) || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floor[i] = floor[i]!.plus(1);
    left--;
  }
  return floor.map((x) => x.div(100));
}

interface Part {
  cell: Cell;
  ttc: D;
}

/** Une formule et les plats qui la composent (lignes dont `menu` cite la formule). */
function menuComponents(items: CashpadItem[], m: CashpadItem): number[] {
  const keys = new Set([m.id, m.productId, m.product].filter((k): k is string => !!k));
  return items.flatMap((it, j) => (it !== m && it.menu && keys.has(it.menu) ? [j] : []));
}

/**
 * Lignes produit si leur somme égale le total du ticket (après répartition des formules et de la remise), sinon null.
 * Une ligne à plusieurs taux est découpée par taux.
 */
function itemLines(r: CashpadReceipt, total: D, base: Cell): { lines: Cell[]; spread: boolean } | null {
  if (!r.items.length) return null;
  const receiptRate = singleReceiptRate(r.taxes);
  for (const mode of ["line", "unit"] as const) {
    const qtys = r.items.map((it) => (it.quantity !== null ? fromCashpad(it.quantity) : new D(1)));
    const amounts: (D | null)[] = r.items.map((it, i) => {
      const price = mode === "line" ? it.finalPrice : (it.unitPrice ?? it.finalPrice);
      if (price === null) return null;
      return mode === "line" ? toEuros(price) : toEuros(price).mul(qtys[i]!).toDecimalPlaces(2);
    });
    if (amounts.some((a) => a === null)) continue;
    const ttc = amounts as D[];
    // Formules : prix réparti sur les plats, au prorata de leur valeur hors formule.
    const share = r.items.map(() => new D(0));
    const isComponent = r.items.map(() => false);
    const dropped = r.items.map(() => false);
    let spread = false;
    r.items.forEach((m, i) => {
      const comps = menuComponents(r.items, m);
      if (!comps.length || (m.type !== null && m.type !== "menu")) return;
      const weights = comps.map((j) => (r.items[j]!.menuValue !== null ? toEuros(r.items[j]!.menuValue!) : new D(0)));
      allocateCents(ttc[i]!, weights).forEach((v, k) => {
        share[comps[k]!] = share[comps[k]!]!.plus(v);
        isComponent[comps[k]!] = true;
      });
      dropped[i] = true;
      spread = true;
    });
    const parts: Part[] = [];
    let ok = true;
    r.items.forEach((it, i) => {
      if (!ok || dropped[i]) return;
      const qty = qtys[i]!;
      const lineTtc = ttc[i]!.plus(share[i]!);
      const common: Cell = {
        ...base,
        type_ligne: "article",
        produit: it.product ?? "Article Cashpad",
        code_article: it.productCode ?? "",
        quantite: qty.isZero() ? "" : qty.toDecimalPlaces(3).toFixed(),
      };
      const rated = it.taxes.filter((t) => t.withTaxes !== null);
      if (!isComponent[i] && rated.length > 1) {
        // Ligne à plusieurs taux : une ligne par taux, au montant TTC de chaque taux.
        let part = new D(0);
        rated.forEach((t, j) => {
          const rate = normalizeRate(t.rate);
          if (!rate) ok = false;
          const v = toEuros(t.withTaxes!);
          part = part.plus(v);
          parts.push({ cell: { ...common, ligne: `${i + 1}.${j + 1}`, taux_tva: rate ?? "" }, ttc: v });
        });
        if (!part.eq(lineTtc)) ok = false;
        return;
      }
      const rate =
        normalizeRate(it.taxes[0]?.rate ?? null) ?? normalizeRate(it.menuTaxes[0]?.rate ?? null) ?? receiptRate;
      if (!rate) {
        ok = false;
        return;
      }
      parts.push({ cell: { ...common, ligne: String(i + 1), taux_tva: rate }, ttc: lineTtc });
    });
    if (!ok) continue;
    const sum = parts.reduce((s, p) => s.plus(p.ttc), new D(0));
    if (!sum.eq(total)) {
      // Remise sur tout le ticket : l'écart est réparti sur les lignes, au prorata de leur montant.
      const discounted = (r.discountTotal !== null && !new D(r.discountTotal).isZero()) || r.offered;
      if (!discounted || !sum.gt(total) || total.isNegative()) continue;
      const off = allocateCents(
        sum.minus(total),
        parts.map((p) => p.ttc),
      );
      parts.forEach((p, k) => (p.ttc = p.ttc.minus(off[k]!)));
      if (parts.some((p) => p.ttc.isNegative())) continue;
      spread = true;
    }
    return { lines: parts.map((p) => ({ ...p.cell, montant_ttc: fr(p.ttc) })), spread };
  }
  return null;
}

/** Ticket d'un seul taux : ce taux vaut pour toutes ses lignes. */
function singleReceiptRate(taxes: CashpadTax[]): string | null {
  const rates = [...new Set(taxes.map((t) => normalizeRate(t.rate)))];
  return rates.length === 1 ? rates[0]! : null;
}

function taxLines(taxes: CashpadTax[], base: Cell): { lines: Cell[]; total: D } | { error: string } {
  const lines: Cell[] = [];
  let total = new D(0);
  for (const [i, t] of taxes.entries()) {
    const rate = normalizeRate(t.rate);
    if (!rate) return { error: `taux de TVA inconnu (${t.rate ?? "absent"}).` };
    if (t.withTaxes === null) return { error: "montant TTC absent du récapitulatif de TVA." };
    const ttc = toEuros(t.withTaxes);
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
