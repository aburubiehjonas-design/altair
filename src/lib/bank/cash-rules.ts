/**
 * Trésorerie automatique depuis Pennylane (v0.144) : fonctions pures, montants en chaînes décimales manipulées avec `Money`.
 * - classement d'une transaction (catégorie Pennylane reconnue, sinon règles ALTAIR) ;
 * - rapprochement transaction ↔ facture (fournisseur ou client) ou ↔ journée de ventes (remise carte, dépôt d'espèces) ;
 * - échéances de TVA à partir du régime renseigné (jamais deviné) et TVA estimée de la période.
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { addMonths, categorize, type BankCategory } from "./rules";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Catégories Pennylane fréquentes → catégorie de trésorerie ALTAIR (mots du libellé de la catégorie). */
const PENNYLANE_CATEGORY_WORDS: { words: string[]; category: BankCategory }[] = [
  {
    words: ["urssaf", "charges sociales", "cotisation", "retraite", "mutuelle", "prevoyance"],
    category: "charges_sociales",
  },
  { words: ["salaire", "remuneration du personnel", "paie"], category: "salaires" },
  { words: ["tva", "impot", "taxe", "cfe", "dgfip"], category: "impots_tva" },
  { words: ["loyer", "location immobiliere"], category: "loyer" },
  { words: ["electricite", "energie", "gaz", "eau"], category: "energie" },
  { words: ["frais bancaire", "commission", "agios"], category: "frais_bancaires" },
  { words: ["emprunt", "pret"], category: "emprunt" },
  { words: ["achat de marchandise", "matiere premiere", "marchandise", "fournisseur"], category: "fournisseurs" },
  { words: ["entretien", "reparation", "maintenance"], category: "entretien" },
  { words: ["assurance", "telephone", "logiciel", "abonnement", "honoraire"], category: "frais_generaux" },
  { words: ["immobilisation", "investissement", "materiel"], category: "investissement" },
  { words: ["virement interne", "transfert interne"], category: "virement_interne" },
  { words: ["vente", "chiffre d'affaires", "encaissement"], category: "ventes_autres" },
];

export type CategorySource = "pennylane" | "rule" | "invoice" | "sales" | null;

/** Catégorie d'une transaction : rapprochement d'abord, puis catégorie posée dans Pennylane, puis règles ALTAIR. */
export function classifyTransaction(
  tx: { label: string | null; amount: string; categories: string[] },
  rules: { keyword: string; direction: string; category: string }[],
): { category: string | null; source: CategorySource } {
  const inflow = !Money.of(tx.amount).isNegative();
  for (const c of tx.categories) {
    const l = fold(c);
    const hit = PENNYLANE_CATEGORY_WORDS.find((x) => x.words.some((w) => l.includes(w)));
    if (hit && (hit.category === "virement_interne" || hit.category.startsWith("ventes") === inflow))
      return { category: hit.category, source: "pennylane" };
  }
  const r = categorize(tx.label ?? "", tx.amount, rules);
  return r ? { category: r, source: "rule" } : { category: null, source: null };
}

export interface InvoiceCandidate {
  ref: string;
  source: "pennylane_supplier" | "pennylane_customer" | "altair_purchase";
  label: string;
  number: string | null;
  amount: string;
  date: string | null;
  dueDate: string | null;
  thirdParty: string | null;
}
export interface SalesDay {
  date: string;
  card: string;
  cash: string;
}
export type TxMatch =
  | { kind: "invoice"; confidence: "sure" | "probable"; invoice: InvoiceCandidate }
  | { kind: "sales"; confidence: "sure" | "probable"; date: string; method: "card" | "cash"; expected: string };

const words = (s: string | null) =>
  fold(s ?? "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !["sas", "sarl", "eurl", "facture", "les", "des", "the"].includes(w));
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Rapproche une transaction :
 * - facture au montant exact (sortie = fournisseur, entrée = client), datée au plus 5 jours après la transaction ;
 *   sûr si un seul candidat ET (numéro ou nom du tiers dans le libellé, ou échéance à 3 jours près), sinon probable si candidat unique ;
 * - sinon, entrée classée « ventes » : journée de ventes 1 à 4 jours avant (carte) ou 0 à 7 jours (espèces) ;
 *   montant exact = sûr ; carte entre 97 % et 100 % du TTC (commission prélevée sur la remise) = probable.
 */
export function matchTransaction(
  tx: { amount: string; date: string; label: string | null; category: string | null },
  invoices: InvoiceCandidate[],
  sales: SalesDay[],
  used: Set<string>,
): TxMatch | null {
  const amt = Money.of(tx.amount).round();
  const inflow = !amt.isNegative();
  const want = (c: InvoiceCandidate) => (c.source === "pennylane_customer") === inflow;
  const cands = invoices.filter(
    (c) =>
      !used.has(c.ref) &&
      want(c) &&
      Money.of(c.amount)
        .round()
        .equals(inflow ? amt : amt.negate()) &&
      (!c.date || c.date <= addDays(tx.date, 5)),
  );
  if (cands.length) {
    const label = fold(tx.label ?? "");
    const scored = cands
      .map((c) => {
        let s = 0;
        if (c.number && label.includes(fold(c.number))) s += 2;
        if (words(c.thirdParty ?? c.label).some((w) => label.includes(w))) s += 1;
        if (c.dueDate && daysBetween(c.dueDate, tx.date) <= 3) s += 1;
        return { c, s };
      })
      .sort((a, b) => b.s - a.s);
    const best = scored[0]!;
    const unique = scored.length === 1 || scored[1]!.s < best.s;
    if (unique) return { kind: "invoice", confidence: best.s > 0 ? "sure" : "probable", invoice: best.c };
    return null;
  }
  if (!inflow || !tx.category?.startsWith("ventes")) return null;
  const method: "card" | "cash" = tx.category === "ventes_especes" ? "cash" : "card";
  const window = sales.filter(
    (d) =>
      !used.has(`sales:${method}:${d.date}`) &&
      (method === "card"
        ? d.date >= addDays(tx.date, -4) && d.date <= addDays(tx.date, -1)
        : d.date >= addDays(tx.date, -7) && d.date <= tx.date),
  );
  for (const d of [...window].sort((a, b) => b.date.localeCompare(a.date))) {
    const expected = Money.of(method === "card" ? d.card : d.cash).round();
    if (expected.isZero()) continue;
    if (expected.equals(amt))
      return { kind: "sales", confidence: "sure", date: d.date, method, expected: expected.toFixed() };
  }
  if (method === "card") {
    for (const d of [...window].sort((a, b) => b.date.localeCompare(a.date))) {
      const expected = Money.of(d.card).round();
      if (expected.isZero()) continue;
      const low = expected.mul("0.97");
      if (amt.compare(expected) <= 0 && amt.compare(low) >= 0)
        return { kind: "sales", confidence: "probable", date: d.date, method, expected: expected.toFixed() };
    }
  }
  return null;
}

export type VatRegime = "monthly" | "quarterly";
export const VAT_REGIMES: { code: VatRegime; label: string }[] = [
  { code: "monthly", label: "Mensuelle (déclaration chaque mois)" },
  { code: "quarterly", label: "Trimestrielle (déclaration chaque trimestre)" },
];

export interface VatPeriod {
  from: string;
  to: string;
  dueDate: string;
}

/**
 * Périodes de TVA dont l'échéance tombe entre `from` et `to` (inclus), d'après le régime et le jour d'échéance renseignés
 * (le jour exact dépend du dossier : à confirmer avec l'expert-comptable ; ALTAIR ne l'invente pas).
 */
export function vatPeriods(regime: VatRegime, dueDay: number, from: string, to: string): VatPeriod[] {
  const out: VatPeriod[] = [];
  const step = regime === "monthly" ? 1 : 3;
  // Premier mois de période candidat : 4 mois avant `from`, aligné sur le trimestre civil si besoin.
  let m = addMonths(`${from.slice(0, 7)}-01`, -4, 1);
  if (step === 3) {
    const mm = Number(m.slice(5, 7)) - 1;
    m = addMonths(m, -(mm % 3), 1);
  }
  for (let i = 0; i < 40; i++) {
    const pFrom = m;
    const pTo = addDays(addMonths(m, step, 1), -1);
    const due = addMonths(addMonths(m, step, 1), 0, dueDay);
    if (due > to) break;
    if (due >= from) out.push({ from: pFrom, to: pTo, dueDate: due });
    m = addMonths(m, step, 1);
  }
  return out;
}

/** TVA nette d'une période : collectée − déductible (positive = à payer, négative = crédit de TVA). */
export const netVat = (collected: string, deductible: string) =>
  Money.of(collected).sub(Money.of(deductible)).toFixed();
