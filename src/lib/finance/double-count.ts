import { Money } from "./money";
import type { Period } from "./data-status";
import { prorataFactor } from "./period";
import type { ExpenseCategory, ExpenseInput } from "./operating-result";
import type { CogsPurchaseInput } from "./cost-of-goods";
import { PURCHASE_LIKE_CATEGORIES } from "./recurrence";

/**
 * Double comptage entre une charge saisie et les factures d'achat (règle FIN-RESULT-002, K-020).
 * Rien n'est jamais supprimé : une charge suspecte sans décision est exclue du résultat estimé, avec son motif visible ;
 * la décision de l'utilisateur (conserver / exclure) est enregistrée et tracée par le service.
 */
export type DoubleCountDecision = "keep" | "exclude";

export interface ExpenseForDedup extends ExpenseInput {
  establishmentId: string;
  supplier: string | null;
  decision: DoubleCountDecision | null;
}

export interface DoubleCountFlag {
  expenseId: string;
  establishmentId: string;
  category: ExpenseCategory;
  confidence: "certain" | "probable";
  invoiceIds: string[];
  /** true : la charge n'entre pas dans le résultat estimé. */
  excluded: boolean;
  decision: DoubleCountDecision | null;
  /** Part de la charge imputable à la fenêtre (prorata FIN-ALLOC-001), en chaîne décimale. */
  amountHt: string;
  reason: string;
}

/** Nom de fournisseur comparable : espaces superflus, casse et accents ignorés. */
export function normalizeSupplier(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

const isPositive = (amount: string) => !Money.of(amount).isNegative() && !Money.of(amount).isZero();

/** Une charge (ou échéance) manuelle d'une catégorie qui recoupe les factures d'achat (K-020). */
export const isDedupCandidate = (e: ExpenseInput) => (e.source === undefined || e.source === "expense") && (PURCHASE_LIKE_CATEGORIES as readonly string[]).includes(e.category);

/**
 * Fenêtre de factures d'achat à charger pour {@link detectDoubleCounting} : la fenêtre analysée étendue aux périodes
 * complètes des charges candidates, pour que le signalement ne dépende pas de la fenêtre affichée.
 */
export function dedupPurchaseWindow(expenses: readonly ExpenseInput[], period: Period): Period {
  const c = expenses.filter(isDedupCandidate);
  return {
    from: c.reduce((m, e) => (e.periodStart < m ? e.periodStart : m), period.from),
    to: c.reduce((m, e) => (e.periodEnd > m ? e.periodEnd : m), period.to),
  };
}

/**
 * `purchases` doit couvrir au moins {@link dedupPurchaseWindow} : une facture est recherchée sur toute la période de la charge.
 * `period` ne sert qu'à proratiser le montant exclu affiché (FIN-ALLOC-001).
 */
export function detectDoubleCounting(expenses: readonly ExpenseForDedup[], purchases: readonly CogsPurchaseInput[], period: Period): { kept: ExpenseInput[]; flags: DoubleCountFlag[] } {
  const kept: ExpenseInput[] = [];
  const flags = new Map<string, DoubleCountFlag & { amount: Money; certain: boolean; invoices: Set<string> }>();
  const strip = (e: ExpenseForDedup): ExpenseInput => {
    const { supplier: _s, decision: _d, ...rest } = e;
    return rest;
  };
  for (const e of expenses) {
    if (!isDedupCandidate(e)) { kept.push(strip(e)); continue; }
    // Recherche sur toute la période de la charge (ou de l'échéance), indépendamment de la fenêtre affichée :
    // la décision d'exclure ne dépend pas du filtre de dates (les moitiés d'un mois s'additionnent au mois).
    const matches = purchases.filter((p) => p.establishmentId === e.establishmentId && p.category === e.category
      && p.date >= e.periodStart && p.date <= e.periodEnd && isPositive(p.amountHt));
    if (!matches.length) { kept.push(strip(e)); continue; }
    const supplier = normalizeSupplier(e.supplier);
    const certain = matches.some((p) => Money.of(p.amountHt).equals(Money.of(e.amountHt)) && supplier !== "" && normalizeSupplier(p.supplier) === supplier);
    const excluded = e.decision !== "keep";
    const share = Money.of(e.amountHt).mul(prorataFactor({ from: e.periodStart, to: e.periodEnd }, period));
    const cur = flags.get(e.id);
    if (cur) {
      cur.amount = cur.amount.add(share);
      cur.certain ||= certain;
      for (const p of matches) cur.invoices.add(p.invoiceId);
    } else {
      flags.set(e.id, {
        expenseId: e.id, establishmentId: e.establishmentId, category: e.category, confidence: "probable", invoiceIds: [], excluded, decision: e.decision,
        amountHt: "0", reason: "", amount: share, certain, invoices: new Set(matches.map((p) => p.invoiceId)),
      });
    }
    if (!excluded) kept.push(strip(e));
  }
  const out: DoubleCountFlag[] = [...flags.values()].map(({ amount, certain, invoices, ...f }) => {
    const n = invoices.size;
    const confidence = certain ? "certain" : "probable";
    const what = `${n} facture(s) d'achat de la même catégorie sur la période de la charge`;
    const reason = f.decision === "keep"
      ? `Conservée par décision de l'utilisateur malgré ${what} (double comptage ${confidence === "certain" ? "certain" : "probable"}).`
      : f.decision === "exclude"
        ? `Exclue du résultat estimé (décision confirmée) : ${what}.`
        : `Exclue du résultat estimé : ${what} (même montant HT et même fournisseur : ${confidence === "certain" ? "oui" : "non"}). La charge reste enregistrée ; confirmez s'il s'agit d'un autre achat.`;
    return { ...f, confidence, invoiceIds: [...invoices].sort(), amountHt: amount.toStorage(), reason };
  });
  return { kept, flags: out };
}

/** Résumé d'une exclusion pour les avertissements (« 2 charge(s) exclue(s)… : 300,00 € »). */
export function excludedSummary(flags: readonly DoubleCountFlag[]): { count: number; amount: Money } {
  const ex = flags.filter((f) => f.excluded);
  return { count: ex.length, amount: Money.sum(ex.map((f) => Money.of(f.amountHt))) };
}
