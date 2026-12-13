/**
 * Tableau de bord des achats (lot Achats 1, porteur 13/12/2026 : « pense comme un patron qui regarde les chiffres des
 * achats ») : périodes comparées et agrégation des réceptions, en décimal exact (Money), sans base de données.
 * Source : les marchandises réellement reçues (bons réceptionnés dans ALTAIR) et leurs frais de livraison. Les factures
 * (saisies ou lues dans Pennylane) n'y sont pas ajoutées : elles décrivent les mêmes achats, les additionner les compterait deux fois.
 */
import { Money } from "@/lib/finance/money";
import { D } from "@/lib/finance/decimal";
import type { Period } from "@/lib/finance/data-status";
import { addDays, addMonthsClamped } from "@/lib/finance/recurrence";

export interface DashboardPeriods {
  today: string;
  /** Du lundi de la semaine en cours à aujourd'hui, et les mêmes jours de la semaine d'avant. */
  week: Period;
  previousWeek: Period;
  /** Du 1er du mois à aujourd'hui, et les mêmes jours du même mois un an avant (N-1). */
  month: Period;
  monthLastYear: Period;
  /** Douze mois civils, du plus ancien au mois en cours (le dernier s'arrête à aujourd'hui). */
  months: Period[];
  /** Première date utile (pour une seule requête). */
  from: string;
}

const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = dimanche

export function dashboardPeriods(today: string): DashboardPeriods {
  const monday = addDays(today, -((dow(today) + 6) % 7));
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthLastYear = { from: addMonthsClamped(monthStart, -12), to: addMonthsClamped(today, -12) };
  const months: Period[] = [];
  for (let k = 11; k >= 0; k--) {
    const from = addMonthsClamped(monthStart, -k);
    const to = k === 0 ? today : addDays(addMonthsClamped(from, 1), -1);
    months.push({ from, to });
  }
  return {
    today, week: { from: monday, to: today }, previousWeek: { from: addDays(monday, -7), to: addDays(today, -7) },
    month: { from: monthStart, to: today }, monthLastYear, months, from: monthLastYear.from < months[0]!.from ? monthLastYear.from : months[0]!.from,
  };
}

export interface ReceivedLine { date: string; supplierId: string; supplierName: string; itemId: string; itemName: string; family: string | null; unit: string; quantity: string; lineHt: string }
export interface ReceivedFee { date: string; supplierId: string; supplierName: string; feeHt: string }

export const inPeriod = (date: string, p: Period) => date >= p.from && date <= p.to;

export const NO_FAMILY = "Sans famille";

export interface Breakdown { key: string; label: string; ht: Money; share: D | null }
export interface TopProduct { itemId: string; name: string; unit: string; quantity: D; ht: Money; supplierNames: string[] }

/** Total HT (marchandises + frais de livraison) reçu sur la période. */
export function totalIn(lines: readonly ReceivedLine[], fees: readonly ReceivedFee[], p: Period): Money {
  let t = Money.zero();
  for (const l of lines) if (inPeriod(l.date, p)) t = t.add(Money.of(l.lineHt));
  for (const f of fees) if (inPeriod(f.date, p)) t = t.add(Money.of(f.feeHt));
  return t;
}

/** Part en % (1 décimale) d'un montant dans un total ; null si le total est nul. */
export function sharePct(part: Money, total: Money): D | null {
  if (total.isZero()) return null;
  return part.amount.div(total.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP);
}

function sortDesc(map: Map<string, { label: string; ht: Money }>, total: Money): Breakdown[] {
  return [...map.entries()].map(([key, v]) => ({ key, label: v.label, ht: v.ht, share: sharePct(v.ht, total) }))
    .filter((r) => !r.ht.isZero())
    .sort((a, b) => b.ht.compare(a.ht) || a.label.localeCompare(b.label, "fr"));
}

/** Achats de la période par fournisseur (frais de livraison compris), du plus gros au plus petit. */
export function bySupplier(lines: readonly ReceivedLine[], fees: readonly ReceivedFee[], p: Period): Breakdown[] {
  const m = new Map<string, { label: string; ht: Money }>();
  const add = (id: string, label: string, v: string) => { const cur = m.get(id); m.set(id, { label, ht: (cur?.ht ?? Money.zero()).add(Money.of(v)) }); };
  for (const l of lines) if (inPeriod(l.date, p)) add(l.supplierId, l.supplierName, l.lineHt);
  for (const f of fees) if (inPeriod(f.date, p)) add(f.supplierId, f.supplierName, f.feeHt);
  return sortDesc(m, totalIn(lines, fees, p));
}

/** Achats de marchandises de la période par famille de produits (frais de livraison à part, ils n'ont pas de famille). */
export function byFamily(lines: readonly ReceivedLine[], p: Period): Breakdown[] {
  const m = new Map<string, { label: string; ht: Money }>();
  let total = Money.zero();
  for (const l of lines) {
    if (!inPeriod(l.date, p)) continue;
    const label = l.family?.trim() || NO_FAMILY;
    const key = label.toLocaleLowerCase("fr");
    const cur = m.get(key);
    m.set(key, { label: cur?.label ?? label, ht: (cur?.ht ?? Money.zero()).add(Money.of(l.lineHt)) });
    total = total.add(Money.of(l.lineHt));
  }
  return sortDesc(m, total);
}

/** Les produits qui ont coûté le plus sur la période (montant HT reçu), avec quantité et fournisseurs. */
export function topProducts(lines: readonly ReceivedLine[], p: Period, limit = 10): TopProduct[] {
  const m = new Map<string, TopProduct>();
  for (const l of lines) {
    if (!inPeriod(l.date, p)) continue;
    const cur = m.get(l.itemId) ?? { itemId: l.itemId, name: l.itemName, unit: l.unit, quantity: new D(0), ht: Money.zero(), supplierNames: [] };
    cur.quantity = cur.quantity.plus(new D(l.quantity));
    cur.ht = cur.ht.add(Money.of(l.lineHt));
    if (!cur.supplierNames.includes(l.supplierName)) cur.supplierNames.push(l.supplierName);
    m.set(l.itemId, cur);
  }
  return [...m.values()].filter((t) => !t.ht.isZero()).sort((a, b) => b.ht.compare(a.ht) || a.name.localeCompare(b.name, "fr")).slice(0, limit);
}

/** Une période n'est comparable que si ALTAIR recevait déjà des commandes à son premier jour (sinon le total serait incomplet). */
export const periodCovered = (p: Period, firstReception: string | null) => !!firstReception && firstReception <= p.from;
