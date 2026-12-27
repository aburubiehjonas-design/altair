/**
 * Flux prévus face à la banque (audit 360° Base et code, C12-182, C12-183) : fonction pure.
 * Le solde de départ contient tout ce que la banque a déjà montré, et rien d'autre. Un flux prévu déjà passé en banque ne se
 * compte donc plus, et une sortie prévue depuis la dernière opération lue se compte encore.
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { occurrences } from "./rules";
import { type PastTx } from "./habitual";

export interface PlanItem {
  label: string;
  category: string | null;
  /** Montant signé (sortie négative). */
  amount: string;
  startDate: string;
  recurrence: string;
  endDate: string | null;
}
export interface PlannedFlow<T extends PlanItem> {
  item: T;
  /** Jour compté dans la prévision : `today` pour une sortie pas encore lue. */
  date: string;
  /** Date saisie, quand elle est passée. */
  late: string | null;
}

/** Peu de paiements par mois : le montant saisi peut être arrondi. Ailleurs, seul le montant exact fait foi. */
const FEW_PAYMENTS = new Set<string | null>(["salaires", "charges_sociales", "loyer", "emprunt"]);
/** Un paiement passe au plus 3 jours avant sa date (week-end), ou jusqu'à 7 jours après. */
const EARLY_DAYS = 3;
const LATE_DAYS = 7;
/** Relevé plus ancien : on ne remonte pas au-delà, comme pour les moyennes (`readUntil`). */
const MAX_UNREAD_DAYS = 31;

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Opérations qui règlent ce flux : une seule, ou plusieurs de la même catégorie (salaires versés un par un). */
function payments(item: PlanItem, date: string, free: ReadonlySet<PastTx>): PastTx[] {
  const amount = Money.of(item.amount);
  const late = item.recurrence === "weekly" ? EARLY_DAYS : LATE_DAYS;
  const near = [...free]
    .filter(
      (t) =>
        t.category === item.category &&
        Money.of(t.amount).isNegative() === amount.isNegative() &&
        days(t.date, date) <= EARLY_DAYS &&
        days(date, t.date) <= late,
    )
    .sort((a, b) => Math.abs(days(a.date, date)) - Math.abs(days(b.date, date)) || a.date.localeCompare(b.date));
  const size = (m: Money) => (m.isNegative() ? m.negate() : m);
  const target = size(amount);
  const alike = (m: Money) =>
    FEW_PAYMENTS.has(item.category)
      ? size(m).compare(target.mul("0.8")) >= 0 && size(m).compare(target.mul("1.2")) <= 0
      : size(m).equals(target);
  const one = near.find((t) => alike(Money.of(t.amount)));
  if (one) return [one];
  return near.length > 1 && alike(Money.sum(near.map((t) => Money.of(t.amount)))) ? near : [];
}

/**
 * Flux prévus à compter entre `today` et `end`. `past` : opérations de la banque dont vient le solde de départ ; vide, les
 * flux gardent simplement leurs dates.
 * - déjà passé en banque (jour même ou quelques jours plus tôt) : retiré, il est dans le solde ;
 * - sortie datée d'après la dernière opération lue, et déjà passée : comptée dès aujourd'hui. Une entrée pas encore lue ne
 *   l'est pas, par prudence, et l'écran le dit.
 */
export function plannedFlows<T extends PlanItem>(
  items: readonly T[],
  past: readonly PastTx[],
  today: string,
  end: string,
): { flows: PlannedFlow<T>[]; unreadFrom: string; notes: string[] } {
  const read = past.filter((t) => t.date <= today);
  const last = read.reduce<string | null>((a, t) => (!a || t.date > a ? t.date : a), null);
  const unreadFrom = last && days(last, today) <= MAX_UNREAD_DAYS ? addDays(last, 1) : today;
  const free = new Set(read);
  const flows: PlannedFlow<T>[] = [];
  const notes: string[] = [];
  // Les échéances d'avant prennent d'abord leur propre paiement : celui de novembre ne règle pas décembre.
  const dated = items
    .flatMap((item) =>
      occurrences(item, last ? addDays(today, -MAX_UNREAD_DAYS - LATE_DAYS) : today, end).map((date) => ({
        item,
        date,
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const { item, date } of dated) {
    const paid = date <= addDays(today, EARLY_DAYS) ? payments(item, date, free) : [];
    paid.forEach((t) => free.delete(t));
    if (paid.length) {
      if (date >= today)
        notes.push(`« ${item.label} », prévu le ${fr(date)}, est déjà passé en banque : il n'est plus compté.`);
      continue;
    }
    if (date >= today) flows.push({ item, date, late: null });
    else if (date >= unreadFrom) {
      if (Money.of(item.amount).isNegative()) {
        flows.push({ item, date: today, late: date });
        notes.push(`« ${item.label} », prévu le ${fr(date)}, n'est pas encore lu en banque : compté dès aujourd'hui.`);
      } else
        notes.push(
          `« ${item.label} », prévu le ${fr(date)}, n'est pas encore lu en banque : cette entrée n'est pas comptée.`,
        );
    }
  }
  return { flows, unreadFrom: unreadFrom < today ? unreadFrom : today, notes };
}
