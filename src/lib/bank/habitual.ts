/**
 * Sorties habituelles de la banque (audit 360° Finance, C19-001) : fonctions pures.
 * La prévision ajoutait les encaissements de ventes estimés sans les salaires, les cotisations, le loyer ni les achats à
 * venir : le solde prévu montait tout seul. Ici, chaque sortie qui revient tous les mois (ou tous les trois mois) dans les
 * transactions lues est prolongée, au montant moyen constaté. Rien n'est deviné : une catégorie vue une seule fois n'est
 * pas prolongée, elle est signalée.
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { addMonths, bankCategoryLabel, occurrences, type BankCategory } from "./rules";

export interface PastTx {
  date: string;
  /** Montant signé (sortie négative). */
  amount: string;
  category: string | null;
  /** Rapprochée d'une facture : déjà comptée avec les fournisseurs. */
  invoiced: boolean;
}
export interface HabitualFlow {
  date: string;
  /** Montant signé (toujours négatif). */
  amount: string;
  category: BankCategory;
  label: string;
  /** Échéance déjà passée sans paiement lu, comptée dès aujourd'hui. */
  late?: true;
}

/** Sorties prolongées. Impôts et TVA exclus (estimés à part) ; investissements exclus (ponctuels). */
export const HABITUAL_CATEGORIES: BankCategory[] = [
  "salaires",
  "charges_sociales",
  "loyer",
  "emprunt",
  "energie",
  "frais_generaux",
  "entretien",
  "frais_bancaires",
  "prelevement_associe",
];
/** Les sorties sans lesquelles une prévision avec ventes est trop optimiste. */
export const ESSENTIAL_CATEGORIES: BankCategory[] = ["salaires", "charges_sociales", "loyer"];
const QUARTERLY = new Set<BankCategory>(["loyer", "charges_sociales", "emprunt", "frais_generaux"]);

/** Un salaire de novembre payé le 5 décembre appartient à novembre : la fenêtre des salaires commence le 8. */
const shiftOf = (c: BankCategory) => (c === "salaires" ? 7 : 0);
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Au-delà de ces jours sans rien lire, l'arrêt vient de la lecture (relevé, caisse) et non d'une fermeture. */
export const CLOSED_DAYS = 4;
/**
 * Premier jour pas encore lu, d'après les dates lues ; `today` si la lecture est à jour (C19-117, C19-120). Une moyenne
 * s'arrête là : les jours pas encore lus ne sont pas des jours à 0 €. Au-delà d'un mois de retard, on ne remonte pas.
 */
export function readUntil(dates: readonly string[], today: string): string {
  const last = dates.reduce<string | null>((a, d) => (d < today && (!a || d > a) ? d : a), null);
  if (!last || dates.some((d) => d >= today)) return today;
  const late = days(last, today) - 1;
  return late > CLOSED_DAYS && late <= 31 ? addDays(last, 1) : today;
}
const mean = (xs: Money[]) => Money.sum(xs).div(xs.length).round();

/** Une seule échéance par mois : deux montants proches le même mois veulent dire qu'un mois a été payé en avance. */
const SINGLE = new Set<BankCategory>(["loyer", "emprunt"]);
/**
 * Loyer ou emprunt : le dernier montant payé, à 15 % près de celui d'avant. Loyer révisé en janvier : la moyenne de décembre
 * et de janvier annonçait février trop bas (C19-515). Au-delà, ce peut être une régularisation : la moyenne reste.
 */
const usualAmount = (category: BankCategory, last: Paid, before: Paid) =>
  SINGLE.has(category) &&
  last.payments.length === 1 &&
  before.payments.length === 1 &&
  last.total.compare(before.total.mul("0.85")) >= 0 &&
  last.total.compare(before.total.mul("1.15")) <= 0
    ? last.total.round()
    : mean([last.total, before.total]);
const near = (a: Money, b: Money) => a.compare(b.mul("0.95")) >= 0 && a.compare(b.mul("1.05")) <= 0;
type Payment = { on: string; amount: Money };
const biggest = (xs: Payment[]) => xs.reduce((a, x) => (x.amount.compare(a.amount) > 0 ? x : a));

/**
 * Jour habituel d'un paiement. Payé le dernier jour d'un mois court (30 novembre, 28 février), il se lit sur le paiement
 * d'avant : le 31 octobre dit « fin de mois », et décembre était prévu le 30 au lieu du 31 (C19-254).
 */
function usualDay(on: string, before: Payment[]): number {
  const day = Number(on.slice(8, 10));
  if (addDays(on, 1).slice(8, 10) !== "01") return day;
  return Math.max(day, ...before.map((p) => Number(p.on.slice(8, 10))));
}

/**
 * Échéances d'un mois, dans l'ordre des dates : `amount` réparti comme les paiements du dernier mois (acompte le 15, solde
 * le 3). Un paiement sous 15 % du mois rejoint la plus grosse échéance, pour ne pas découper en petites lignes.
 */
function slotsOf(payments: Payment[], total: Money, amount: Money): Payment[] {
  const byDay = new Map<string, Money>();
  for (const p of payments) byDay.set(p.on, (byDay.get(p.on) ?? Money.zero()).add(p.amount));
  const all = [...byDay].map(([on, v]) => ({ on, amount: v }));
  const main = biggest(all);
  const others = all
    .filter((x) => x !== main && x.amount.compare(total.mul("0.15")) >= 0)
    .map((x) => ({ on: x.on, amount: amount.mul(x.amount.toFixed()).div(total.toFixed()).round() }));
  const rest = amount.sub(Money.sum(others.map((x) => x.amount)));
  return [...others, { on: main.on, amount: rest }].sort((x, y) => x.on.localeCompare(y.on));
}

interface Paid {
  total: Money;
  payments: Payment[];
}

/** Paiements d'une catégorie, rangés par mois payé. */
function paiementsParMois(past: readonly PastTx[], category: BankCategory, keyOf: (d: string) => string) {
  const byMonth = new Map<string, Paid>();
  const own = past
    .filter((t) => t.category === category && !t.invoiced && Money.of(t.amount).isNegative())
    .map((t) => ({ date: t.date, amount: Money.of(t.amount).negate() }))
    .sort((x, y) => x.date.localeCompare(y.date));
  for (const t of own) {
    let key = keyOf(t.date),
      on = t.date;
    // C19-023 : un loyer de décembre payé dès le 30 novembre, alors que novembre a déjà le sien, appartient à décembre.
    if (SINGLE.has(category) && Number(t.date.slice(8, 10)) >= 25) {
      const next = addMonths(key, 1, 1);
      const twin = byMonth.get(key)?.payments.some((x) => near(x.amount, t.amount) && days(x.on, t.date) >= 14);
      const paidNext = own.some((x) => keyOf(x.date) === next && days(next, x.date) < 24 && near(x.amount, t.amount));
      if (twin && !paidNext) {
        key = next;
        on = next;
      }
    }
    const cur = byMonth.get(key) ?? { total: Money.zero(), payments: [] };
    cur.total = cur.total.add(t.amount);
    cur.payments.push({ on, amount: t.amount });
    byMonth.set(key, cur);
  }
  return byMonth;
}

/** Ce qui reste dû va d'abord aux dernières échéances : un acompte déjà payé ne revient pas. */
function resteParEcheance(slots: readonly Payment[], reste: Money) {
  let left = reste;
  const open: { on: string; due: Money }[] = [];
  for (const slot of [...slots].reverse()) {
    const due = left.compare(slot.amount) < 0 ? left : slot.amount;
    left = left.sub(due);
    if (due.isZero()) continue;
    const latest = open[0];
    if (latest && due.compare(slot.amount.mul("0.2")) < 0) latest.due = latest.due.add(due);
    else open.push({ on: slot.on, due });
  }
  return open;
}

/**
 * Sorties mensuelles et trimestrielles à venir entre `today` et `end`.
 * - mensuelle : présente dans chacun des deux derniers mois complets couverts par l'historique ; montant moyen de ces mois
 *   (loyer et emprunt : le dernier montant, C19-515), aux jours des paiements du dernier mois (acompte et solde restent deux échéances) ;
 * - trimestrielle (loyer, cotisations, emprunt, frais) : deux paiements à trois mois d'écart, rien entre les deux ; arrêtée
 *   si la banque est lue un mois après l'échéance sans la voir ;
 * - dernier mois pas entièrement lu (relevé en retard) : les deux mois d'avant servent de repère (C19-120) ;
 * - mois en cours : seul le reste à payer compte ; payé à 80 % ou plus, le mois est considéré comme réglé.
 */
export function habitualOutflows(txs: PastTx[], today: string, end: string, skip: ReadonlySet<string>): HabitualFlow[] {
  const out: HabitualFlow[] = [];
  const past = txs.filter((t) => t.date <= today);
  if (!past.length) return out;
  const first = past.reduce((a, t) => (t.date < a ? t.date : a), today);
  const lastRead = past.reduce((a, t) => (t.date > a ? t.date : a), first);
  for (const category of HABITUAL_CATEGORIES) {
    if (skip.has(category)) continue;
    const shift = shiftOf(category);
    const keyOf = (d: string) => monthStart(addDays(d, -shift));
    const byMonth = paiementsParMois(past, category, keyOf);
    if (!byMonth.size) continue;
    const current = keyOf(today);
    let m1 = addMonths(current, -1, 1),
      m2 = addMonths(current, -2, 1);
    let start = current;
    /** Un mois compte s'il est lu depuis son début (tolérance de 4 jours : week-end et jours fériés). */
    const covered = (m: string) => first <= addDays(m, shift + 4);
    const label = bankCategoryLabel(category);
    // C19-120 : le relevé s'arrête avant la fin du dernier mois et sa sortie n'y est pas (ou en partie). Elle n'a pas
    // disparu : le mois d'avant sert de repère, et ce qui reste dû compte dès aujourd'hui si le retard est court.
    const m3 = addMonths(current, -3, 1);
    const seen1 = byMonth.get(m1)?.total ?? Money.zero(),
      seen2 = byMonth.get(m2)?.total;
    const unread = lastRead < addDays(current, shift - 1);
    if (unread && seen2 && byMonth.has(m3) && covered(m3) && seen1.compare(seen2.mul("0.8")) < 0) {
      if (days(lastRead, today) <= 7) start = m1;
      [m1, m2] = [m2, m3];
    }
    const last = byMonth.get(m1);
    /** Même jour dans le mois `key` (ou le suivant, salaire payé début de mois) ; le 31 devient le 30 ou le 28. */
    const dateIn = (key: string, on: string, before: Payment[]) =>
      addMonths(key, monthStart(on) === keyOf(on) ? 0 : 1, usualDay(on, before));
    if (last && covered(m1) && covered(m2) && byMonth.has(m2)) {
      const amount = usualAmount(category, last, byMonth.get(m2)!);
      const slots = slotsOf(last.payments, last.total, amount);
      for (let key = start; key <= end; key = addMonths(key, 1, 1)) {
        // Mois à venir compris : un loyer de janvier déjà payé le 30 décembre était encore annoncé jusqu'au 31 (C12-320).
        const paid = byMonth.get(key)?.total ?? Money.zero();
        if (paid.compare(amount.mul("0.8")) >= 0) continue;
        const open = resteParEcheance(slots, amount.sub(paid));
        for (const o of open) {
          let date = dateIn(key, o.on, byMonth.get(m2)!.payments);
          const late = key <= current && date < today;
          if (late) date = today;
          if (date > end) continue;
          const amount = o.due.round().negate().toFixed();
          out.push({ date, amount, category, label: `${label} (habituel)`, ...(late && { late }) });
        }
      }
      continue;
    }
    if (!QUARTERLY.has(category)) continue;
    const keys = [...byMonth.keys()].sort();
    const a = keys.at(-2),
      b = keys.at(-1)!;
    if (!a || addMonths(a, 3, 1) !== b) continue;
    const ref = byMonth.get(b)!;
    for (let key = addMonths(b, 3, 1), i = 0; i < 5; key = addMonths(key, 3, 1), i++) {
      const date = dateIn(key, biggest(ref.payments).on, byMonth.get(a)!.payments);
      if (date > end) break;
      // La banque est lue un mois au-delà de l'échéance et rien n'est passé : la sortie s'est arrêtée (C19-250).
      if (lastRead >= addDays(date, 31)) break;
      out.push({
        date: date < today ? today : date,
        amount: ref.total.round().negate().toFixed(),
        category,
        label: `${label} (habituel, trimestriel)`,
        ...(date < today && { late: true as const }),
      });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.label.localeCompare(y.label));
}

/** Sortie saisie dans Flux prévus. */
export interface PlannedOutflow {
  category: string | null;
  /** Montant signé (sortie négative). */
  amount: string;
  startDate: string;
  recurrence: string;
  endDate: string | null;
}
/** Un flux saisi à plus de ces jours de l'échéance habituelle est une autre sortie (13e mois le 20, salaire le 28). */
const SAME_DUE_DAYS = 7;
const euros = (m: Money) =>
  `${m
    .toFixed()
    .replace(".", ",")
    .replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")}\u00a0€`;
const listed = (dates: string[]) =>
  [...new Set(dates)]
    .sort()
    .map((d) => d.split("-").reverse().join("/"))
    .join(", ");

/**
 * Flux prévus et sorties habituelles de la même catégorie (C19-249, C19-258). Un flux qui revient remplace l'habitude à
 * partir de son premier mois. Un flux « une seule fois » ne la remplace que ce mois-là, s'il en a à peu près le montant ET
 * la date. Une prime, ou un 13e mois à une autre date, s'ajoute. Dans le doute, l'écran dit ce qui a été compté.
 * `unreadFrom` : premier jour pas encore lu en banque (`plannedFlows`), un flux saisi depuis ce jour compte encore.
 */
export function plannedOver(plans: readonly PlannedOutflow[], today: string, end: string, unreadFrom = today) {
  const live = plans.filter(
    (p) => p.category && Money.of(p.amount).isNegative() && occurrences(p, unreadFrom, end).length,
  );
  const keyOf = (category: string, date: string) => monthStart(addDays(date, -shiftOf(category as BankCategory)));
  /** Premier mois couvert par un flux qui revient, par catégorie. */
  const since = new Map<string, string>();
  for (const p of live.filter((x) => x.recurrence !== "once")) {
    const key = keyOf(p.category!, p.startDate);
    if (!since.has(p.category!) || key < since.get(p.category!)!) since.set(p.category!, key);
  }
  const once = live.filter((p) => p.recurrence === "once");
  const total = (xs: readonly { amount: string }[]) => Money.sum(xs.map((x) => Money.of(x.amount).negate()));
  const notes: string[] = [];
  /** Même échéance : date proche. Un loyer ou un emprunt n'a qu'une échéance, une sortie en retard n'a plus de date. */
  const sameDue = (p: PlannedOutflow, f: HabitualFlow) =>
    SINGLE.has(f.category) || f.late === true || Math.abs(days(p.startDate, f.date)) <= SAME_DUE_DAYS;
  return {
    /** Toutes les catégories saisies, même une seule fois. */
    categories: new Set(live.map((p) => p.category!)),
    /** Catégories déjà entièrement remplacées par un flux qui revient. */
    replaced: new Set([...since].filter(([c, key]) => key <= keyOf(c, today)).map(([c]) => c)),
    /** À écrire à l'écran, après `keep` : ce qu'un flux saisi a remplacé, ou ce qui s'y ajoute alors que c'est douteux. */
    notes,
    /** Sorties habituelles que les flux prévus ne contiennent pas déjà. */
    keep(flows: readonly HabitualFlow[]): HabitualFlow[] {
      const kept = new Set(flows.filter((f) => !(keyOf(f.category, f.date) >= (since.get(f.category) ?? "9999"))));
      const months = new Set(once.map((p) => `${p.category}|${keyOf(p.category!, p.startDate)}`));
      for (const month of months) {
        const same = [...kept].filter((f) => `${f.category}|${keyOf(f.category, f.date)}` === month);
        if (!same.length) continue;
        const typed = once.filter((p) => `${p.category}|${keyOf(p.category!, p.startDate)}` === month);
        const close = typed.filter((p) => same.some((f) => sameDue(p, f)));
        let used: PlannedOutflow[] = [],
          gone: HabitualFlow[] = [];
        if (total(close).compare(total(same).mul("0.8")) >= 0) [used, gone] = [close, same];
        // Acompte et solde sont deux échéances : un flux du montant de l'une ne remplace que celle-là.
        else
          for (const p of close) {
            const v = Money.of(p.amount).negate();
            const twin = same.find((f) => {
              const due = Money.of(f.amount).negate();
              const alike = v.compare(due.mul("0.8")) >= 0 && v.compare(due.mul("1.2")) <= 0;
              return !gone.includes(f) && alike && sameDue(p, f);
            });
            if (twin) {
              used = [...used, p];
              gone = [...gone, twin];
            }
          }
        gone.forEach((f) => kept.delete(f));
        const name = bankCategoryLabel(same[0]!.category);
        const say = (ps: PlannedOutflow[]) =>
          `${name} : ${euros(total(ps))} saisis le ${listed(ps.map((p) => p.startDate))}`;
        const usual = (fs: HabitualFlow[]) =>
          `${euros(total(fs))} habituels ${fs.some((f) => f.late) ? "pas encore vus en banque" : `du ${listed(fs.map((f) => f.date))}`}`;
        if (gone.length) {
          // Salaire et 13e mois déjà saisis tous les deux : rien à ajouter.
          const both = total(used).compare(total(gone).mul("1.8")) >= 0;
          const advice = both ? "" : ` Si c'est un paiement en plus, saisissez aussi les ${euros(total(gone))}.`;
          notes.push(`${say(used)} remplacent les ${usual(gone)}.${advice}`);
        }
        const added = typed.filter((p) => !used.includes(p));
        const left = same.filter((f) => !gone.includes(f));
        if (left.some((f) => total(added).compare(Money.of(f.amount).negate().mul("0.8")) >= 0))
          notes.push(
            `${say(added)} s'ajoutent aux ${usual(left)}. Si c'est le même paiement, saisissez-le à la date et au montant habituels.`,
          );
      }
      return flows.filter((f) => kept.has(f));
    },
    /**
     * Un flux qui revient, bien plus petit que l'habitude qu'il remplace, est dit (C19-259) : 200 € de prime par mois à la
     * place de 3 000 € de salaires. `flows` : toutes les habitudes jusqu'à `until`, comparées sur trois mois entiers.
     */
    smaller(flows: readonly HabitualFlow[], until: string): string[] {
      return [...since].flatMap(([category, start]) => {
        const next = addMonths(keyOf(category, today), 1, 1);
        const from = addDays(start > next ? start : next, shiftOf(category as BankCategory));
        const to = addDays(addMonths(monthStart(from), 3, 1), shiftOf(category as BankCategory) - 1);
        if (to > until) return [];
        const usual = total(flows.filter((f) => f.category === category && f.date >= from && f.date <= to)).div(3);
        const typed = live
          .filter((p) => p.category === category && p.recurrence !== "once")
          .flatMap((p) => occurrences(p, from, to).map(() => p));
        const planned = total(typed).div(3);
        if (planned.compare(usual.mul("0.8")) >= 0) return [];
        return [
          `${bankCategoryLabel(category)} : ${euros(planned.round())} par mois saisis dans Flux prévus remplacent ${euros(usual.round())} habituels. Si c'est un paiement en plus, saisissez aussi les paiements habituels.`,
        ];
      });
    },
  };
}

/**
 * Achats fournisseurs à venir, au-delà des factures déjà connues : rythme hebdomadaire moyen des paiements des 8 dernières
 * semaines lues (semaines entières seulement), moins ce que l'échéancier contient déjà.
 * `known` : factures fournisseurs non échues et flux prévus « fournisseurs », montants positifs.
 */
export function upcomingPurchases(
  txs: PastTx[],
  known: { date: string; amount: string }[],
  today: string,
  end: string,
): { weekly: string; weeks: number; flows: HabitualFlow[] } | null {
  const until = readUntil(
    txs.map((t) => t.date),
    today,
  );
  const past = txs.filter((t) => t.date < until && t.date >= addDays(until, -56));
  if (!past.length) return null;
  const first = past.reduce((a, t) => (t.date < a ? t.date : a), until);
  const weeks = Math.floor(days(first, until) / 7);
  if (weeks < 4) return null;
  const from = addDays(until, -7 * weeks);
  const spent = past.filter((t) => t.date >= from && t.category === "fournisseurs" && Money.of(t.amount).isNegative());
  if (!spent.length) return null;
  const weekly = Money.sum(spent.map((t) => Money.of(t.amount).negate())).div(weeks);
  const flows: HabitualFlow[] = [];
  let emitted = Money.zero();
  for (let start = today; start <= end; start = addDays(start, 7)) {
    const stop = addDays(start, 6) < end ? addDays(start, 6) : end;
    const expected = weekly.mul(days(today, stop) + 1).div(7);
    const listed = Money.sum(known.filter((k) => k.date <= stop).map((k) => Money.of(k.amount)));
    const rest = expected.sub(listed).sub(emitted).round();
    if (rest.isNegative() || rest.isZero()) continue;
    emitted = emitted.add(rest);
    const middle = addDays(start, 3);
    flows.push({
      date: middle < stop ? middle : stop,
      amount: rest.negate().toFixed(),
      category: "fournisseurs",
      label: "Achats fournisseurs à venir (rythme habituel)",
    });
  }
  return { weekly: weekly.round().toFixed(), weeks, flows };
}
