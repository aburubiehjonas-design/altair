/**
 * Sorties habituelles de la banque (audit 360° Finance, C19-001) : fonctions pures.
 * La prévision ajoutait les encaissements de ventes estimés sans les salaires, les cotisations, le loyer ni les achats à
 * venir : le solde prévu montait tout seul. Ici, chaque sortie qui revient tous les mois (ou tous les trois mois) dans les
 * transactions lues est prolongée, au montant moyen constaté. Rien n'est deviné : une catégorie vue une seule fois n'est
 * pas prolongée, elle est signalée.
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { addMonths, bankCategoryLabel, type BankCategory } from "./rules";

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
const mean = (xs: Money[]) => Money.sum(xs).div(xs.length).round();

/**
 * Sorties mensuelles et trimestrielles à venir entre `today` et `end`.
 * - mensuelle : présente dans chacun des deux derniers mois complets couverts par l'historique ; montant moyen de ces mois,
 *   au jour de la plus grosse sortie du dernier mois ;
 * - trimestrielle (loyer, cotisations, emprunt, frais) : deux paiements à trois mois d'écart, rien entre les deux ;
 * - mois en cours : seul le reste à payer compte ; payé à 80 % ou plus, le mois est considéré comme réglé.
 */
export function habitualOutflows(txs: PastTx[], today: string, end: string, skip: ReadonlySet<string>): HabitualFlow[] {
  const out: HabitualFlow[] = [];
  const past = txs.filter((t) => t.date <= today);
  if (!past.length) return out;
  const first = past.reduce((a, t) => (t.date < a ? t.date : a), today);
  for (const category of HABITUAL_CATEGORIES) {
    if (skip.has(category)) continue;
    const shift = shiftOf(category);
    const keyOf = (d: string) => monthStart(addDays(d, -shift));
    const byMonth = new Map<string, { total: Money; biggest: Money; on: string }>();
    for (const t of past) {
      const amount = Money.of(t.amount);
      if (t.category !== category || t.invoiced || !amount.isNegative()) continue;
      const v = amount.negate();
      const key = keyOf(t.date);
      const cur = byMonth.get(key) ?? { total: Money.zero(), biggest: Money.zero(), on: t.date };
      cur.total = cur.total.add(v);
      if (v.compare(cur.biggest) > 0) {
        cur.biggest = v;
        cur.on = t.date;
      }
      byMonth.set(key, cur);
    }
    if (!byMonth.size) continue;
    const current = keyOf(today);
    const m1 = addMonths(current, -1, 1),
      m2 = addMonths(current, -2, 1);
    /** Un mois compte s'il est lu depuis son début (tolérance de 4 jours : week-end et jours fériés). */
    const covered = (m: string) => first <= addDays(m, shift + 4);
    const label = bankCategoryLabel(category);
    const last = byMonth.get(m1);
    /** Même jour dans le mois `key` (ou le suivant, salaire payé début de mois) ; le 31 devient le 30 ou le 28. */
    const dateIn = (key: string, on: string) =>
      addMonths(key, monthStart(on) === keyOf(on) ? 0 : 1, Number(on.slice(8, 10)));
    if (last && covered(m1) && covered(m2) && byMonth.has(m2)) {
      const amount = mean([last.total, byMonth.get(m2)!.total]);
      for (let key = current, i = 0; i < 13; key = addMonths(key, 1, 1), i++) {
        let date = dateIn(key, last.on);
        let due = amount;
        if (key === current) {
          const paid = byMonth.get(key)?.total ?? Money.zero();
          if (paid.compare(amount.mul("0.8")) >= 0) continue;
          due = amount.sub(paid);
          if (date < today) date = today;
        }
        if (date > end) break;
        out.push({ date, amount: due.round().negate().toFixed(), category, label: `${label} (habituel)` });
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
      const date = dateIn(key, ref.on);
      if (date > end) break;
      out.push({
        date: date < today ? today : date,
        amount: ref.total.round().negate().toFixed(),
        category,
        label: `${label} (habituel, trimestriel)`,
      });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.label.localeCompare(y.label));
}

/**
 * Achats fournisseurs à venir, au-delà des factures déjà connues : rythme hebdomadaire moyen des paiements des 8 dernières
 * semaines (semaines entières seulement), moins ce que l'échéancier contient déjà.
 * `known` : factures fournisseurs non échues et flux prévus « fournisseurs », montants positifs.
 */
export function upcomingPurchases(
  txs: PastTx[],
  known: { date: string; amount: string }[],
  today: string,
  end: string,
): { weekly: string; weeks: number; flows: HabitualFlow[] } | null {
  const past = txs.filter((t) => t.date < today && t.date >= addDays(today, -56));
  if (!past.length) return null;
  const first = past.reduce((a, t) => (t.date < a ? t.date : a), today);
  const weeks = Math.floor(days(first, today) / 7);
  if (weeks < 4) return null;
  const from = addDays(today, -7 * weeks);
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
