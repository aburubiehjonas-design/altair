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
 * Une vente ne paie qu'une commission de plateforme, celle de la règle la plus précise (C19-139) : « Uber » (moyen de paiement)
 * passe avant « Livraison » (canal), sinon une livraison Uber payait 30 % deux fois. La redevance de franchise s'y ajoute.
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

/** Le moyen de paiement est celui que vise une règle : « Uber Eats » pour « uber », sans majuscules ni accents. */
export const paymentMatches = (matchPayment: string, method: string) =>
  norm(method).includes(norm(matchPayment.trim()));

/** Vrai si la vente entre dans l'assiette de la règle. */
export function saleMatchesRule(
  rule: Pick<FeeRule, "matchChannel" | "matchPayment">,
  sale: Pick<FeeSale, "channel" | "paymentMethod">,
): boolean {
  if (rule.matchChannel && sale.channel !== rule.matchChannel) return false;
  if (rule.matchPayment && !(sale.paymentMethod && paymentMatches(rule.matchPayment, sale.paymentMethod))) return false;
  return true;
}

/** Précision du ciblage d'une règle : le moyen de paiement passe avant le canal, les deux ensemble avant tout. */
const precision = (r: Pick<FeeRule, "matchChannel" | "matchPayment">) =>
  (r.matchPayment ? 2 : 0) + (r.matchChannel ? 1 : 0);

/**
 * Règles dont la vente entre dans l'assiette : redevances toutes, commissions de plateforme les plus précises du jour.
 * `matches` : la vente correspond à la règle, hors dates (même réponse pour toutes les ventes du même canal et moyen).
 */
function rulesOfSale(matches: readonly FeeRule[], sale: FeeSale): FeeRule[] {
  const hit = matches.filter((r) => sale.businessDate >= r.validFrom && (!r.validTo || sale.businessDate <= r.validTo));
  const best = Math.max(0, ...hit.filter((r) => r.kind === "plateforme").map(precision));
  return hit.filter((r) => r.kind !== "plateforme" || precision(r) === best);
}

const PLATFORMS: readonly [string, RegExp][] = [
  ["uber", /\buber/],
  ["deliveroo", /\bdeliveroo/],
  ["just eat", /\bjust[\s-]?eat/],
  ["thefork", /\bthe[\s-]?fork|\bla[\s-]?fourchette/],
];
/** Plateformes connues citées dans un texte. */
const platformsIn = (text: string) => PLATFORMS.filter(([, re]) => re.test(text)).map(([name]) => name);

interface NamedRule {
  id: string;
  establishmentId: string;
  category: ExpenseCategory;
  names: string[];
  platforms: string[];
}
const named = (r: FeeRule): NamedRule => {
  const names = [r.label, r.matchPayment ?? ""].map((x) => norm(x).trim());
  const { id, establishmentId, kind } = r;
  return { id, establishmentId, category: FEE_CATEGORY[kind], names, platforms: platformsIn(names.join(" ")) };
};

/**
 * Règles remplacées par une charge réelle, parmi celles du même établissement et du même poste ; null : toutes.
 * 1. La charge cite la plateforme d'une règle (« UBER BV » et la règle « Commission Uber Eats »), son nom ou son moyen de
 *    paiement : ces règles seulement.
 * 2. Elle cite une plateforme sans règle à ce nom : les règles qui ne nomment aucune plateforme (« Livraison »), qui peuvent la
 *    compter déjà.
 * 3. Rien de reconnu : toutes, pour ne jamais compter deux fois.
 */
function replacedRules(rules: readonly NamedRule[], charge: RealCharge): Set<string> | null {
  const text = norm(charge.text ?? "");
  const cited = platformsIn(text);
  const own = rules.filter(
    (r) => r.category === charge.category && (!charge.establishmentId || charge.establishmentId === r.establishmentId),
  );
  const matched = own.filter((r) =>
    r.platforms.length
      ? r.platforms.some((x) => cited.includes(x))
      : r.names.some((n) => n.length >= 4 && text.includes(n)),
  );
  if (matched.length) return new Set(matched.map((r) => r.id));
  return cited.length ? new Set(own.filter((r) => !r.platforms.length).map((r) => r.id)) : null;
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
  // PERF (audit 360°, chantier 10, tour 26) : seules les charges d'un poste estimé ici peuvent remplacer une règle. Les noms
  // étaient relus pour chaque charge de l'année, achats et salaires compris, et pour chaque vente.
  const categories = new Set(input.rules.map((r) => FEE_CATEGORY[r.kind]));
  const real = input.real.filter((r) => categories.has(r.category));
  const names = input.rules.map(named);
  const replacedBy = new Map(real.map((r) => [r, replacedRules(names, r)] as const));
  const salesOf = new Map<string, Map<string, Money>>(input.rules.map((r) => [r.id, new Map()]));
  const matching = new Map<string, FeeRule[]>();
  const matchesOf = (s: FeeSale) => {
    const key = JSON.stringify([s.establishmentId, s.channel, s.paymentMethod]);
    let m = matching.get(key);
    if (!m)
      matching.set(
        key,
        (m = input.rules.filter((r) => r.establishmentId === s.establishmentId && saleMatchesRule(r, s))),
      );
    return m;
  };
  for (const s of input.sales)
    for (const rule of rulesOfSale(matchesOf(s), s)) {
      const byDay = salesOf.get(rule.id)!;
      byDay.set(
        s.businessDate,
        (byDay.get(s.businessDate) ?? Money.zero()).add(Money.of(rule.basis === "ttc" ? s.amountTtc : s.amountHt)),
      );
    }
  for (const rule of input.rules) {
    const cat = FEE_CATEGORY[rule.kind];
    const rate = new D(rule.ratePct).div(100);
    const replacing = real.filter(
      (r) =>
        r.category === cat &&
        (!r.establishmentId || r.establishmentId === rule.establishmentId) &&
        (replacedBy.get(r)?.has(rule.id) ?? true),
    );
    const covered = (d: string) => replacing.some((r) => r.periodStart <= d && r.periodEnd >= d);
    const byDay = salesOf.get(rule.id)!;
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
