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
  { keyword: "remise de carte", direction: "in", category: "ventes_cb" },
  { keyword: "rem cb", direction: "in", category: "ventes_cb" },
  { keyword: "rem carte", direction: "in", category: "ventes_cb" },
  { keyword: "remcb", direction: "in", category: "ventes_cb" },
  { keyword: "telecollecte", direction: "in", category: "ventes_cb" },
  { keyword: "versement especes", direction: "in", category: "ventes_especes" },
  { keyword: "versement d especes", direction: "in", category: "ventes_especes" },
  { keyword: "vrst especes", direction: "in", category: "ventes_especes" },
  { keyword: "depot especes", direction: "in", category: "ventes_especes" },
  { keyword: "depot d especes", direction: "in", category: "ventes_especes" },
  { keyword: "uber eats", direction: "in", category: "ventes_autres" },
  { keyword: "deliveroo", direction: "in", category: "ventes_autres" },
  { keyword: "edenred", direction: "in", category: "ventes_autres" },
  { keyword: "pluxee", direction: "in", category: "ventes_autres" },
  { keyword: "swile", direction: "in", category: "ventes_autres" },
  { keyword: "urssaf", direction: "out", category: "charges_sociales" },
  { keyword: "klesia", direction: "out", category: "charges_sociales" },
  { keyword: "ag2r", direction: "out", category: "charges_sociales" },
  { keyword: "malakoff", direction: "out", category: "charges_sociales" },
  { keyword: "retraite", direction: "out", category: "charges_sociales" },
  { keyword: "dgfip", direction: "out", category: "impots_tva" },
  { keyword: "impot", direction: "out", category: "impots_tva" },
  { keyword: "finances publiques", direction: "out", category: "impots_tva" },
  { keyword: "edf", direction: "out", category: "energie" },
  { keyword: "engie", direction: "out", category: "energie" },
  { keyword: "veolia", direction: "out", category: "energie" },
  { keyword: "commission", direction: "out", category: "frais_bancaires" },
  // « frais » seul rangeait « METRO PRODUITS FRAIS » en frais bancaires (C19-020).
  { keyword: "frais bancaire", direction: "out", category: "frais_bancaires" },
  { keyword: "frais de tenue", direction: "out", category: "frais_bancaires" },
  { keyword: "frais tenue", direction: "out", category: "frais_bancaires" },
  { keyword: "frais virement", direction: "out", category: "frais_bancaires" },
  { keyword: "frais rejet", direction: "out", category: "frais_bancaires" },
  { keyword: "cotisation carte", direction: "out", category: "frais_bancaires" },
  { keyword: "cotis carte", direction: "out", category: "frais_bancaires" },
  { keyword: "agios", direction: "out", category: "frais_bancaires" },
  { keyword: "interets debiteurs", direction: "out", category: "frais_bancaires" },
  { keyword: "salaire", direction: "out", category: "salaires" },
  { keyword: "loyer", direction: "out", category: "loyer" },
  { keyword: "echeance pret", direction: "out", category: "emprunt" },
  { keyword: "echeance de pret", direction: "out", category: "emprunt" },
  { keyword: "ech pret", direction: "out", category: "emprunt" },
  { keyword: "echeance emprunt", direction: "out", category: "emprunt" },
  { keyword: "remboursement pret", direction: "out", category: "emprunt" },
  { keyword: "remboursement de pret", direction: "out", category: "emprunt" },
  { keyword: "remb pret", direction: "out", category: "emprunt" },
  // C12-411 : libellés courants des relevés français. Un mot à deux sens (« paie » et « paiement », « CFE ») n'est pas proposé.
  { keyword: "remise amex", direction: "in", category: "ventes_cb" },
  { keyword: "american express", direction: "in", category: "ventes_cb" },
  { keyword: "sumup", direction: "in", category: "ventes_cb" },
  { keyword: "zettle", direction: "in", category: "ventes_cb" },
  { keyword: "worldline", direction: "in", category: "ventes_cb" },
  { keyword: "stripe", direction: "in", category: "ventes_cb" },
  { keyword: "remise cheque", direction: "in", category: "ventes_autres" },
  { keyword: "uber bv", direction: "in", category: "ventes_autres" },
  { keyword: "just eat", direction: "in", category: "ventes_autres" },
  { keyword: "thefork", direction: "in", category: "ventes_autres" },
  { keyword: "bimpli", direction: "in", category: "ventes_autres" },
  { keyword: "ancv", direction: "in", category: "ventes_autres" },
  { keyword: "up dejeuner", direction: "in", category: "ventes_autres" },
  { keyword: "deblocage pret", direction: "in", category: "apport" },
  { keyword: "prevoyance", direction: "out", category: "charges_sociales" },
  { keyword: "taxe sur les salaires", direction: "out", category: "impots_tva" },
  { keyword: "taxe fonciere", direction: "out", category: "impots_tva" },
  { keyword: "eau de paris", direction: "out", category: "energie" },
  { keyword: "com carte", direction: "out", category: "frais_bancaires" },
  { keyword: "frais irregularite", direction: "out", category: "frais_bancaires" },
  { keyword: "assurance", direction: "out", category: "frais_generaux" },
  { keyword: "bouygues telecom", direction: "out", category: "frais_generaux" },
  { keyword: "sacem", direction: "out", category: "frais_generaux" },
  { keyword: "pennylane", direction: "out", category: "frais_generaux" },
  { keyword: "cashpad", direction: "out", category: "frais_generaux" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Signes et espaces ramenés à un espace : les banques écrivent « REMISE  CB », « VERSEMENT D'ESPECES » ou « COTIS. CARTE » (C19-324). */
const plain = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Le mot est-il dans le libellé ? Un mot court (moins de 5 lettres) doit commencer un mot : « eau » rangeait
 * « BUREAU VALLEE » dans l'énergie (C19-064). « Loyer » ne se lit pas dans « EMPLOYER » (C12-411).
 */
function hasKeyword(label: string, keyword: string): boolean {
  if (!keyword) return false;
  if (keyword === "loyer") return label.replace(/employer/g, " ").includes(keyword);
  if (keyword.length >= 5) return label.includes(keyword);
  for (let i = label.indexOf(keyword); i >= 0; i = label.indexOf(keyword, i + 1))
    if (i === 0 || !/[a-z]/.test(label[i - 1]!) || !/[a-z]/.test(keyword[0]!)) return true;
  return false;
}

type Rule = { keyword: string; direction: string; category: string };
/** Règles préparées une fois par liste, les mots les plus longs d'abord : un relevé compte jusqu'à 20 000 opérations. */
const prepared = new WeakMap<readonly Rule[], { rule: Rule; raw: string; plain: string }[]>();
function prepare(rules: readonly Rule[]) {
  let ready = prepared.get(rules);
  if (!ready) {
    ready = [...rules]
      .sort((a, b) => b.keyword.length - a.keyword.length)
      .map((rule) => ({ rule, raw: fold(rule.keyword).trim(), plain: plain(rule.keyword) }));
    prepared.set(rules, ready);
  }
  return ready;
}

/** Première règle qui s'applique (les mots les plus longs d'abord : « remise carte » avant « carte »). */
export function categorize(label: string, amount: string, rules: readonly Rule[]): string | null {
  const raw = fold(label),
    l = plain(label);
  const out = Money.of(amount).isNegative();
  for (const r of prepare(rules)) {
    if (r.rule.direction === "in" && out) continue;
    if (r.rule.direction === "out" && !out) continue;
    if (hasKeyword(l, r.plain) || hasKeyword(raw, r.raw)) return r.rule.category;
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
