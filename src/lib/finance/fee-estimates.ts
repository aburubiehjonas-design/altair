import { D } from "./decimal";
import { Money } from "./money";
import { eachDay } from "./period";
import type { ExpenseCategory, ExpenseInput } from "./operating-result";
import type { Period } from "./data-status";

/**
 * Commissions des plateformes et redevances de franchise (v0.163, FIN-FEES-001), sans saisie de montant :
 * charge du jour = ventes concernées du jour × taux + forfait mensuel ÷ nombre de jours du mois.
 * Ventes concernées : toutes (redevance), ou celles du canal et/ou dont le moyen de paiement contient le texte réglé
 * (ex. « uber »). Base TTC (habituelle des plateformes) ou HT (habituelle des franchises).
 * Une charge réelle du même poste sur la même période et le même établissement (facture d'achat, Pennylane, saisie)
 * remplace l'estimation de ces jours : jamais de double comptage. Une facture qui nomme une de vos plateformes (« Uber ») ne
 * remplace que celle-là : la commission de Deliveroo disparaissait avec (C19-103). Une charge sans nom connu remplace tout.
 */
export interface FeeRule {
  id: string;
  establishmentId: string;
  kind: "plateforme" | "franchise";
  label: string;
  ratePct: string;
  basis: "ttc" | "ht";
  matchChannel: string | null;
  matchPayment: string | null;
  fixedMonthlyHt: string | null;
  validFrom: string;
  validTo: string | null;
}
export interface FeeSale {
  establishmentId: string;
  businessDate: string;
  amountHt: string;
  amountTtc: string;
  channel: string | null;
  paymentMethod: string | null;
}
export interface RealCharge {
  establishmentId?: string;
  category: ExpenseCategory;
  periodStart: string;
  periodEnd: string;
  /** Fournisseur et libellé : dit de quelle plateforme vient la facture. */
  text?: string;
}

export const FEE_CATEGORY: Record<FeeRule["kind"], ExpenseCategory> = {
  plateforme: "platform_commissions",
  franchise: "franchise_royalties",
};

const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Vrai si la vente entre dans l'assiette de la règle. */
export function saleMatchesRule(
  rule: Pick<FeeRule, "matchChannel" | "matchPayment">,
  sale: Pick<FeeSale, "channel" | "paymentMethod">,
): boolean {
  if (rule.matchChannel && sale.channel !== rule.matchChannel) return false;
  if (rule.matchPayment && !(sale.paymentMethod && norm(sale.paymentMethod).includes(norm(rule.matchPayment.trim()))))
    return false;
  return true;
}

const PLATFORM_NAMES = ["uber", "deliveroo", "just eat", "thefork"];
/** Mots qui désignent la plateforme d'une règle : nom, premier mot du nom (« uber » pour « Uber Eats »), moyen de paiement. */
function ruleNames(rule: Pick<FeeRule, "label" | "matchPayment">): string[] {
  const label = norm(rule.label).trim();
  const first = label.split(/[^a-z0-9]+/)[0] ?? "";
  const generic = ["commission", "commissions", "redevance", "redevances", "livraison", "plateforme", "franchise"];
  return [label, generic.includes(first) ? "" : first, norm(rule.matchPayment ?? "").trim()].filter(
    (x) => x.length >= 4,
  );
}

const daysInMonth = (iso: string) =>
  new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();

export interface FeeEstimateResult {
  expenses: ExpenseInput[];
  /** Par règle : assiette, montant estimé, jours remplacés par une charge réelle. */
  detail: {
    ruleId: string;
    label: string;
    establishmentId: string;
    base: string;
    amountHt: string;
    replacedDays: number;
    days: number;
  }[];
}

export function estimateFees(input: {
  rules: readonly FeeRule[];
  sales: readonly FeeSale[];
  real: readonly RealCharge[];
  period: Period;
}): FeeEstimateResult {
  const expenses: ExpenseInput[] = [];
  const detail: FeeEstimateResult["detail"] = [];
  const days = eachDay(input.period);
  /** Règles nommées par chaque charge réelle, parmi celles du même établissement et du même poste. */
  const named = new Map<RealCharge, Set<string> | null>(
    input.real.map((r) => {
      const text = norm(r.text ?? "");
      const ids = input.rules
        .filter(
          (x) =>
            FEE_CATEGORY[x.kind] === r.category &&
            (!r.establishmentId || r.establishmentId === x.establishmentId) &&
            ruleNames(x).some((n) => text.includes(n)),
        )
        .map((x) => x.id);
      // Aucune règle nommée : la charge vaut pour toutes, sauf si elle nomme une autre plateforme connue.
      return [r, ids.length || PLATFORM_NAMES.some((n) => text.includes(n)) ? new Set(ids) : null];
    }),
  );
  for (const rule of input.rules) {
    const cat = FEE_CATEGORY[rule.kind];
    const rate = new D(rule.ratePct).div(100);
    const covered = (d: string) =>
      input.real.some(
        (r) =>
          r.category === cat &&
          (!r.establishmentId || r.establishmentId === rule.establishmentId) &&
          (named.get(r)?.has(rule.id) ?? true) &&
          r.periodStart <= d &&
          r.periodEnd >= d,
      );
    const byDay = new Map<string, Money>();
    for (const s of input.sales) {
      if (s.establishmentId !== rule.establishmentId || !saleMatchesRule(rule, s)) continue;
      byDay.set(
        s.businessDate,
        (byDay.get(s.businessDate) ?? Money.zero()).add(Money.of(rule.basis === "ttc" ? s.amountTtc : s.amountHt)),
      );
    }
    let base = Money.zero(),
      total = Money.zero(),
      replaced = 0,
      active = 0;
    for (const d of days) {
      if (d < rule.validFrom || (rule.validTo && d > rule.validTo)) continue;
      active++;
      if (covered(d)) {
        replaced++;
        continue;
      }
      const sales = byDay.get(d) ?? Money.zero();
      // Montant exact, sans arrondi intermédiaire (arrondi au centime à l'affichage seulement).
      let amount = sales.mul(rate);
      if (rule.fixedMonthlyHt) amount = amount.add(Money.of(rule.fixedMonthlyHt).div(daysInMonth(d)));
      base = base.add(sales);
      if (amount.isZero()) continue;
      total = total.add(amount);
      expenses.push({
        id: `redevance:${rule.id}:${d}`,
        source: "fee_estimate",
        establishmentId: rule.establishmentId,
        category: cat,
        periodStart: d,
        periodEnd: d,
        amountHt: amount.amount.toString(),
        status: "estimated",
      });
    }
    detail.push({
      ruleId: rule.id,
      label: rule.label,
      establishmentId: rule.establishmentId,
      base: base.amount.toString(),
      amountHt: total.amount.toString(),
      replacedDays: replaced,
      days: active,
    });
  }
  return { expenses, detail };
}
