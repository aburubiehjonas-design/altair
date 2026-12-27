/**
 * Banque et trésorerie : catégories, règles de classement, rapprochement et prévision (fonctions pures).
 * Les montants restent des chaînes décimales manipulées avec `Money` (aucun flottant).
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { namesParty, quotesNumber } from "./names";

export const BANK_CATEGORIES = [
  { code: "ventes_cb", label: "Encaissements carte", dir: "in" },
  { code: "ventes_especes", label: "Dépôts d'espèces", dir: "in" },
  { code: "ventes_autres", label: "Autres encaissements de ventes (titres-restaurant, plateformes…)", dir: "in" },
  { code: "apport", label: "Apport, prêt reçu", dir: "in" },
  { code: "autre_entree", label: "Autre entrée", dir: "in" },
  { code: "fournisseurs", label: "Fournisseurs (marchandises)", dir: "out" },
  { code: "salaires", label: "Salaires", dir: "out" },
  { code: "charges_sociales", label: "Charges sociales (URSSAF, retraite, mutuelle)", dir: "out" },
  { code: "impots_tva", label: "Impôts et TVA", dir: "out" },
  { code: "loyer", label: "Loyer et charges locatives", dir: "out" },
  { code: "energie", label: "Énergie et eau", dir: "out" },
  { code: "frais_generaux", label: "Frais généraux (assurance, téléphone, logiciels…)", dir: "out" },
  { code: "entretien", label: "Entretien et réparations", dir: "out" },
  { code: "frais_bancaires", label: "Frais bancaires et commissions carte", dir: "out" },
  { code: "emprunt", label: "Remboursement d'emprunt", dir: "out" },
  { code: "investissement", label: "Investissement (matériel, travaux)", dir: "out" },
  { code: "prelevement_associe", label: "Rémunération ou prélèvement de l'associé", dir: "out" },
  { code: "autre_sortie", label: "Autre sortie", dir: "out" },
  { code: "virement_interne", label: "Virement entre vos comptes", dir: "any" },
] as const;
export type BankCategory = (typeof BANK_CATEGORIES)[number]["code"];
export const isBankCategory = (c: string): c is BankCategory => BANK_CATEGORIES.some((x) => x.code === c);
export const bankCategoryLabel = (c: string | null) =>
  c ? (BANK_CATEGORIES.find((x) => x.code === c)?.label ?? c) : "À classer";

/** Règles proposées au démarrage (mots fréquents des relevés français). Modifiables. */
export const DEFAULT_RULES: { keyword: string; direction: "in" | "out" | "any"; category: BankCategory }[] = [
  { keyword: "remise carte", direction: "in", category: "ventes_cb" },
  { keyword: "remise cb", direction: "in", category: "ventes_cb" },
  { keyword: "versement especes", direction: "in", category: "ventes_especes" },
  { keyword: "urssaf", direction: "out", category: "charges_sociales" },
  { keyword: "dgfip", direction: "out", category: "impots_tva" },
  { keyword: "impot", direction: "out", category: "impots_tva" },
  { keyword: "edf", direction: "out", category: "energie" },
  { keyword: "engie", direction: "out", category: "energie" },
  { keyword: "commission", direction: "out", category: "frais_bancaires" },
  // « frais » seul rangeait « METRO PRODUITS FRAIS » en frais bancaires (C19-020).
  { keyword: "frais bancaire", direction: "out", category: "frais_bancaires" },
  { keyword: "frais de tenue", direction: "out", category: "frais_bancaires" },
  { keyword: "frais tenue", direction: "out", category: "frais_bancaires" },
  { keyword: "frais virement", direction: "out", category: "frais_bancaires" },
  { keyword: "salaire", direction: "out", category: "salaires" },
  { keyword: "loyer", direction: "out", category: "loyer" },
  { keyword: "echeance pret", direction: "out", category: "emprunt" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Le mot est-il dans le libellé ? Un mot court (moins de 5 lettres) doit commencer un mot : « eau » rangeait
 * « BUREAU VALLEE » dans l'énergie (C19-064).
 */
function hasKeyword(label: string, keyword: string): boolean {
  if (!keyword) return false;
  if (keyword.length >= 5) return label.includes(keyword);
  for (let i = label.indexOf(keyword); i >= 0; i = label.indexOf(keyword, i + 1))
    if (i === 0 || !/[a-z]/.test(label[i - 1]!) || !/[a-z]/.test(keyword[0]!)) return true;
  return false;
}

/** Première règle qui s'applique (les mots les plus longs d'abord : « remise carte » avant « carte »). */
export function categorize(
  label: string,
  amount: string,
  rules: { keyword: string; direction: string; category: string }[],
): string | null {
  const l = fold(label);
  const out = Money.of(amount).isNegative();
  const sorted = [...rules].sort((a, b) => b.keyword.length - a.keyword.length);
  for (const r of sorted) {
    if (r.direction === "in" && out) continue;
    if (r.direction === "out" && !out) continue;
    if (hasKeyword(l, fold(r.keyword).trim())) return r.category;
  }
  return null;
}

/** Montant attendu en banque pour une facture : une sortie d'argent, une rentrée pour un avoir. */
const expectedAmount = (inv: { totalTtc: string; kind: string }) =>
  inv.kind === "credit_note" ? Money.of(inv.totalTtc).round() : Money.of(inv.totalTtc).round().negate();

/**
 * Factures dont le montant attendu est celui d'une opération, rangées une fois : comparer 5 000 opérations à 2 000 factures une
 * à une bloquait le serveur 6 secondes, pour tout le monde (C12-119). Les autres factures ont de toute façon la note 0.
 */
export function invoicesByAmount<T extends { totalTtc: string; kind: string }>(
  invoices: readonly T[],
): (amount: string) => readonly T[] {
  const byCents = new Map<bigint, T[]>();
  for (const inv of invoices) {
    const cents = expectedAmount(inv).toMinor();
    const list = byCents.get(cents);
    if (list) list.push(inv);
    else byCents.set(cents, [inv]);
  }
  return (amount) => byCents.get(Money.of(amount).toMinor()) ?? [];
}

/**
 * Note de rapprochement opération ↔ facture fournisseur (0 à 100) : montant exact obligatoire (TTC, signe inclus),
 * puis proximité de la date (échéance ou date de facture) et nom du fournisseur ou numéro de la facture dans le libellé.
 */
export function matchScore(
  tx: { amount: string; bookingDate: string; label: string },
  inv: {
    totalTtc: string;
    kind: string;
    invoiceDate: string;
    dueDate: string | null;
    supplier: string;
    invoiceNumber?: string;
  },
): number {
  if (!Money.of(tx.amount).round().equals(expectedAmount(inv))) return 0;
  const target = inv.dueDate ?? inv.invoiceDate;
  const days = Math.abs((Date.parse(tx.bookingDate) - Date.parse(target)) / 86_400_000);
  if (tx.bookingDate < addDays(inv.invoiceDate, -5)) return 0;
  let score = 50;
  if (days <= 3) score += 20;
  else if (days <= 15) score += 10;
  else if (days > 90) score -= 20;
  if (namesParty(tx.label, inv.supplier) || quotesNumber(tx.label, inv.invoiceNumber ?? null)) score += 30;
  return Math.max(1, Math.min(100, score));
}

export type PlanRecurrence = "once" | "weekly" | "monthly" | "quarterly";
export const RECURRENCES: { code: PlanRecurrence; label: string }[] = [
  { code: "once", label: "Une seule fois" },
  { code: "weekly", label: "Chaque semaine" },
  { code: "monthly", label: "Chaque mois" },
  { code: "quarterly", label: "Chaque trimestre" },
];

/** Ajoute n mois en gardant le jour (dernier jour du mois si besoin : 31 → 30 ou 28). */
export function addMonths(iso: string, n: number, day = Number(iso.slice(8, 10))): string {
  const y = Number(iso.slice(0, 4)),
    m = Number(iso.slice(5, 7)) - 1 + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
}

/** Dates d'un flux prévu entre `from` et `to` (inclus). */
export function occurrences(
  item: { startDate: string; recurrence: string; endDate: string | null },
  from: string,
  to: string,
): string[] {
  const out: string[] = [];
  const end = item.endDate && item.endDate < to ? item.endDate : to;
  const day = Number(item.startDate.slice(8, 10));
  for (let i = 0, d = item.startDate; d <= end && i < 2000; i++) {
    if (d >= from) out.push(d);
    if (item.recurrence === "once") break;
    d =
      item.recurrence === "weekly"
        ? addDays(item.startDate, 7 * (i + 1))
        : addMonths(item.startDate, (i + 1) * (item.recurrence === "quarterly" ? 3 : 1), day);
  }
  return out;
}

export type Flow = { date: string; amount: string; label: string; kind: "facture" | "prevu" | "ventes"; ref?: string };

/** Courbe de trésorerie jour par jour : solde de départ + flux (les flux en retard tombent le premier jour). */
export function projectBalance(start: string, from: string, days: number, flows: Flow[]) {
  const byDay = new Map<string, Money>();
  for (const f of flows) {
    const d = f.date < from ? from : f.date;
    byDay.set(d, (byDay.get(d) ?? Money.zero()).add(Money.of(f.amount)));
  }
  let bal = Money.of(start);
  const series: { date: string; balance: string; delta: string }[] = [];
  let low: { date: string; balance: string } | null = null;
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const delta = byDay.get(d) ?? Money.zero();
    bal = bal.add(delta);
    series.push({ date: d, balance: bal.toFixed(), delta: delta.toFixed() });
    if (!low || bal.compare(Money.of(low.balance)) < 0) low = { date: d, balance: bal.toFixed() };
  }
  return { series, end: bal.toFixed(), low: low ?? { date: from, balance: bal.toFixed() } };
}
