/**
 * Trésorerie automatique depuis Pennylane (v0.144) : fonctions pures, montants en chaînes décimales manipulées avec `Money`.
 * - classement d'une transaction (catégorie Pennylane reconnue, sinon règles ALTAIR) ;
 * - rapprochement transaction ↔ facture (fournisseur ou client) ou ↔ journée de ventes (remise carte, dépôt d'espèces) ;
 * - échéances de TVA à partir du régime renseigné (jamais deviné) et TVA estimée de la période.
 */
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { namesParty, quotesNumber } from "./names";
import { addMonths, categorize, type BankCategory } from "./rules";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Catégories Pennylane fréquentes → catégorie de trésorerie ALTAIR (mots entiers du libellé, singulier ou pluriel).
 * C19-020 : la recherche se faisait au milieu des mots. « Frais de paiement » contient « paie » et devenait un salaire,
 * « Fournitures de bureau » contient « eau » et devenait de l'énergie.
 */
const PENNYLANE_CATEGORY_WORDS: { words: string[]; category: BankCategory }[] = [
  { words: ["cfe", "cotisation fonciere", "taxe sur les salaires", "taxe sur salaire"], category: "impots_tva" },
  {
    words: ["urssaf", "charge sociale", "cotisation", "retraite", "mutuelle", "prevoyance"],
    category: "charges_sociales",
  },
  { words: ["salaire", "remuneration du personnel", "paie", "paye"], category: "salaires" },
  { words: ["tva", "impot", "taxe", "dgfip"], category: "impots_tva" },
  { words: ["loyer", "location immobiliere"], category: "loyer" },
  { words: ["electricite", "energie", "gaz", "eau"], category: "energie" },
  { words: ["frais bancaire", "frais de paiement", "commission", "agio"], category: "frais_bancaires" },
  { words: ["emprunt", "pret"], category: "emprunt" },
  { words: ["matiere premiere", "marchandise", "fournisseur"], category: "fournisseurs" },
  { words: ["entretien", "reparation", "maintenance"], category: "entretien" },
  {
    words: ["assurance", "telephone", "telephonie", "internet", "logiciel", "abonnement", "honoraire"],
    category: "frais_generaux",
  },
  { words: ["immobilisation", "investissement", "materiel"], category: "investissement" },
  { words: ["virement interne", "transfert interne"], category: "virement_interne" },
  { words: ["vente", "chiffre d'affaires", "encaissement"], category: "ventes_autres" },
];
const plain = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const PENNYLANE_CATEGORY_RULES = PENNYLANE_CATEGORY_WORDS.map(({ words, category }) => ({
  category,
  re: new RegExp(
    `\\b(${words
      .map((w) =>
        plain(w)
          .split(" ")
          .map((x) => `${x}[sx]?`)
          .join(" "),
      )
      .join("|")})\\b`,
  ),
}));

export type CategorySource = "pennylane" | "rule" | "invoice" | "sales" | null;

/** Catégorie d'une transaction : rapprochement d'abord, puis catégorie posée dans Pennylane, puis règles ALTAIR. */
export function classifyTransaction(
  tx: { label: string | null; amount: string; categories: string[] },
  rules: { keyword: string; direction: string; category: string }[],
): { category: string | null; source: CategorySource } {
  const inflow = !Money.of(tx.amount).isNegative();
  for (const c of tx.categories) {
    const l = plain(c);
    const hit = PENNYLANE_CATEGORY_RULES.find((x) => x.re.test(l));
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

/** Le libellé de l'opération dit le numéro de cette facture. */
export const quotesInvoice = (label: string | null, invoice: InvoiceCandidate) => quotesNumber(label, invoice.number);
/** Montant arrondi, en clé de recherche (0 et -0 sont le même montant). */
const amountKey = (m: Money) => {
  const r = m.round();
  return r.isZero() ? "0" : r.toFixed();
};

/** Factures rangées par sens et par montant exact (C12-033) : un gros restaurant en a des milliers, relues pour chaque transaction. */
export interface InvoiceIndex {
  /** Entrées d'argent (factures client) puis sorties (factures fournisseur). */
  inflow: Map<string, InvoiceCandidate[]>;
  outflow: Map<string, InvoiceCandidate[]>;
}
export function indexInvoices(invoices: readonly InvoiceCandidate[]): InvoiceIndex {
  const out: InvoiceIndex = { inflow: new Map(), outflow: new Map() };
  for (const c of invoices) {
    const side = c.source === "pennylane_customer" ? out.inflow : out.outflow;
    const key = amountKey(Money.of(c.amount));
    const same = side.get(key);
    if (same) same.push(c);
    else side.set(key, [c]);
  }
  return out;
}

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Rapproche une transaction :
 * - facture au montant exact (sortie = fournisseur, entrée = client), datée au plus 5 jours après la transaction ;
 *   sûr si un seul candidat ET (numéro ou nom du tiers dans le libellé, ou échéance à 3 jours près), sinon probable si candidat unique,
 *   ou si les candidats à égalité sont tous du même tiers (la plus proche en date) ;
 * - sinon, entrée classée « ventes » : journée de ventes 1 à 4 jours avant (carte) ou 0 à 7 jours (espèces) ;
 *   montant exact = sûr ; carte entre 97 % et 100 % du TTC (commission prélevée sur la remise) = probable.
 */
export function matchTransaction(
  tx: { amount: string; date: string; label: string | null; category: string | null },
  invoices: readonly InvoiceCandidate[] | InvoiceIndex,
  sales: SalesDay[],
  used: Set<string>,
): TxMatch | null {
  const amt = Money.of(tx.amount).round();
  const inflow = !amt.isNegative();
  const index = "inflow" in invoices ? invoices : indexInvoices(invoices);
  const latest = addDays(tx.date, 5);
  const cands = (inflow ? index.inflow.get(amountKey(amt)) : index.outflow.get(amountKey(amt.negate())))?.filter(
    (c) => !used.has(c.ref) && (!c.date || c.date <= latest),
  );
  if (cands?.length) {
    const scored = cands
      .map((c) => {
        let s = 0;
        if (quotesNumber(tx.label, c.number)) s += 2;
        if (namesParty(tx.label, c.thirdParty ?? c.label)) s += 1;
        if (c.dueDate && daysBetween(c.dueDate, tx.date) <= 3) s += 1;
        return { c, s };
      })
      .sort((a, b) => b.s - a.s);
    const best = scored[0]!;
    const unique = scored.length === 1 || scored[1]!.s < best.s;
    if (unique) return { kind: "invoice", confidence: best.s > 0 ? "sure" : "probable", invoice: best.c };
    // Plusieurs factures du même montant chez le même tiers (un loyer, un abonnement) : la plus proche de l'opération.
    // Laissé sans facture, le loyer passait pour une habitude à prévoir en plus de sa prochaine facture (C19-251).
    const tied = scored.filter((x) => x.s === best.s).map((x) => x.c);
    const third = tied[0]!.thirdParty?.trim();
    const target = (c: InvoiceCandidate) => c.dueDate ?? c.date;
    if (!third || tied.some((c) => c.thirdParty?.trim() !== third || !target(c))) return null;
    const closest = tied.reduce((a, c) =>
      daysBetween(target(c)!, tx.date) < daysBetween(target(a)!, tx.date) ? c : a,
    );
    return { kind: "invoice", confidence: "probable", invoice: closest };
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

export type VatSetting = { vatRegime: VatRegime | null; vatDueDay: number | null };
/**
 * Déclaration de TVA d'un restaurant au sein de sa société (C07-294) : une société n'en dépose qu'une, alors que le réglage est
 * gardé par restaurant. Non renseignée ici, celle des autres restaurants sert si elle est la même pour tous ; `differs` dit
 * qu'un autre restaurant de la société en a une différente.
 */
export function vatInCompany(
  own: VatSetting,
  others: readonly VatSetting[],
): VatSetting & { shared: boolean; differs: boolean } {
  const key = (v: VatSetting) => (v.vatRegime && v.vatDueDay ? `${v.vatRegime}|${v.vatDueDay}` : null);
  const known = new Map(others.flatMap((v) => (key(v) ? [[key(v)!, v] as const] : [])));
  const mine = key(own);
  const { vatRegime, vatDueDay } = own;
  if (mine) return { vatRegime, vatDueDay, shared: false, differs: [...known.keys()].some((k) => k !== mine) };
  const [only] = known.size === 1 ? known.values() : [];
  return only
    ? { vatRegime: only.vatRegime, vatDueDay: only.vatDueDay, shared: true, differs: false }
    : { vatRegime, vatDueDay, shared: false, differs: known.size > 1 };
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
