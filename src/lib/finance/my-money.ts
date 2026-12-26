import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money } from "./money";
import type { Figure } from "./data-status";
import type { OperatingResult } from "./operating-result";

/**
 * « Mon argent » (Finance lot 3, v0.454) : les chiffres clés d'une période sur un seul écran, chacun en euros et en
 * pourcentage du CA HT. Tout vient du résultat opérationnel estimé (ventes de caisse, achats et inventaires, masse
 * salariale estimée, charges Pennylane) et des pertes déclarées en stock. Aucun flottant ; une donnée absente reste
 * « Donnée manquante ». Estimation de gestion : jamais un résultat comptable (Pennylane reste la comptabilité officielle).
 */

export interface LossTotal {
  /** Somme HT des pertes valorisées (chaîne décimale), null si aucune perte déclarée sur la période. */
  amountHt: string | null;
  /** Pertes déclarées (hors retours fournisseur et pertes annulées). */
  count: number;
  /** Pertes sans coût connu (non valorisées, donc absentes du montant). */
  unvalued: number;
  lastAt: string | null;
}

export interface MoneyCard {
  key: "revenue" | "gross_margin" | "payroll" | "purchases" | "food" | "drinks" | "losses" | "profit";
  amount: Figure;
  /** Part du CA HT (unité percent), null pour le CA lui-même. */
  share: Figure | null;
  /** Base de la part : « CA », « CA nourriture » ou « CA boissons » (audit Finance F-15). */
  shareBase?: string;
  /** Une baisse est une bonne nouvelle (coûts, pertes). */
  lowerIsBetter: boolean;
}

const pct = (num: Money, den: Money) =>
  den.isZero() || den.isNegative()
    ? null
    : num.amount.div(den.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1);
const money = (f: Figure) => (f.value === null ? null : Money.of(f.value));

function shareOf(amount: Figure, revenue: Figure, base = "CA"): Figure {
  const a = money(amount),
    r = money(revenue);
  const value = a && r ? pct(a, r) : null;
  return {
    ...amount,
    key: `${amount.key}_share`,
    label: `${amount.label} (part du ${base})`,
    unit: "percent",
    value,
    status: value === null ? "missing" : amount.status,
    reliability: value === null ? "none" : amount.reliability,
    formula: `${amount.label} ÷ ${base} HT × 100, arrondi à 0,1`,
  };
}

/** CA HT de la caisse séparé en nourriture et boissons, d'après la catégorie de chaque ligne (null : la caisse ne la donne pas). */
export interface RevenueSplit {
  foodHt: string | null;
  drinksHt: string | null;
}

const DRINK_WORDS = new Set([
  "boisson",
  "boissons",
  "vin",
  "vins",
  "biere",
  "bieres",
  "cocktail",
  "cocktails",
  "aperitif",
  "aperitifs",
  "digestif",
  "digestifs",
  "soft",
  "softs",
  "the",
  "thes",
  "spiritueux",
  "alcool",
  "alcools",
  "champagne",
  "champagnes",
  "drink",
  "drinks",
  "eau",
  "eaux",
  "soda",
  "sodas",
  "cave",
  "pression",
  "whisky",
  "rhum",
  "gin",
  "vodka",
  "liqueur",
  "liqueurs",
  "cidre",
  "infusion",
  "infusions",
  // C19-068 : pluriels et rayons courants d'une caisse, comptés jusque-là en nourriture.
  "whiskys",
  "whiskies",
  "rhums",
  "gins",
  "vodkas",
  "tequila",
  "tequilas",
  "pastis",
  "cidres",
  "sake",
  "sakes",
  "digeo",
  "digeos",
  "mocktail",
  "mocktails",
  "spritz",
  "sirop",
  "sirops",
  "limonade",
  "limonades",
  "smoothie",
  "smoothies",
  "milkshake",
  "milkshakes",
  "tisane",
  "tisanes",
]);

/**
 * Côté d'une catégorie de caisse (audit Finance F-15) : « drinks » si un mot de boisson y figure (vins, bar, cafés…),
 * sinon « food » ; null sans catégorie. Comparaison sans accents ni casse, mot par mot (« gâteau » n'est pas « eau »).
 */
export function salesSide(category: string | null | undefined): "food" | "drinks" | null {
  if (!category || !category.trim()) return null;
  const words = category
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (words.some((w) => DRINK_WORDS.has(w))) return "drinks";
  // FIN-07 : mots ambigus (« Plat chaud », « Jus de viande », « Café gourmand », « Le bar à huîtres ») : boisson seulement
  // s'ils sont seuls (« Bar », « Cafés ») ou avec un fruit (« Jus d'orange »).
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));
  if (meaningful.length === 1 && AMBIGUOUS_DRINK_WORDS.has(meaningful[0]!)) return "drinks";
  if (meaningful.includes("jus") && meaningful.some((w) => FRUIT_WORDS.has(w))) return "drinks";
  return "food";
}

const AMBIGUOUS_DRINK_WORDS = new Set(["bar", "cafe", "cafes", "jus", "chaud", "chauds", "chaudes", "froides"]);
const FRUIT_WORDS = new Set(["fruit", "fruits", "orange", "oranges", "pomme", "pommes", "presse", "presses", "frais"]);
const STOP_WORDS = new Set(["le", "la", "les", "l", "de", "du", "des", "d", "et", "a", "au", "aux"]);

/**
 * Coût nourriture ou boissons en % de son propre CA quand la caisse distingue les deux (C-03), sinon en % du CA total.
 * Une seule règle pour Mon argent, Budget, les objectifs calculés et l'alerte de coût nourriture (C19-094).
 */
export function costOnSide(
  r: Pick<OperatingResult, "chargesByCategory" | "foodCostRatio" | "beverageCostRatio">,
  split: RevenueSplit | null,
  side: "food" | "beverage",
): Figure {
  const f = side === "food" ? r.foodCostRatio : r.beverageCostRatio;
  const base = side === "food" ? "CA nourriture" : "CA boissons";
  const sideHt = side === "food" ? split?.foodHt : split?.drinksHt;
  const amount = r.chargesByCategory.find((c) => c.category === side)?.amountHt;
  if (!sideHt || amount === undefined || f.value === null) return f;
  const den = Money.of(sideHt);
  if (den.isZero() || den.isNegative()) return f;
  return {
    ...f,
    value: Money.of(amount).amount.div(den.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    formula: `${f.label} HT ÷ ${base} HT × 100`,
  };
}

/** Les huit cartes de « Mon argent » pour une période. */
export function moneyCards(r: OperatingResult, losses: LossTotal, split: RevenueSplit | null = null): MoneyCard[] {
  const base = r.revenueHt;
  const cat = (c: string) => r.chargesByCategory.find((x) => x.category === c);
  const amountFig = (
    key: string,
    label: string,
    value: string | null,
    formula: string,
    from: Figure,
    warnings: string[] = [],
  ): Figure => ({
    ...from,
    key,
    label,
    unit: "EUR",
    value,
    formula,
    status: value === null ? "missing" : from.status === "missing" ? "estimated" : from.status,
    reliability: value === null ? "none" : from.reliability === "none" ? "low" : from.reliability,
    warnings: value === null ? [`${label} : Donnée manquante sur la période.`, ...warnings] : warnings,
  });
  const food = cat("food"),
    drinks = cat("beverage"),
    payroll = cat("payroll");
  const before = money(r.operatingResult);

  const revenue = { ...base, label: "Chiffre d'affaires HT" };
  const grossMargin = { ...r.grossMargin, label: "Marge brute" };
  const payrollFig = amountFig(
    "payroll",
    "Masse salariale",
    payroll ? Money.of(payroll.amountHt).round().toFixed() : null,
    "Masse salariale chargée estimée (heures × taux × charges patronales) ou charges « salaires et cotisations », proratisées à la période",
    r.laborCostRatio,
    r.laborCostRatio.warnings,
  );
  const purchases = { ...r.costOfGoods, label: "Coût d'achat" };
  const foodFig = amountFig(
    "food",
    "Coût nourriture",
    food ? Money.of(food.amountHt).round().toFixed() : null,
    "Achats alimentaires consommés (entre deux inventaires, sinon achats datés), proratisés",
    r.foodCostRatio,
    r.foodCostRatio.warnings,
  );
  const drinksFig = amountFig(
    "drinks",
    "Boissons (coût)",
    drinks ? Money.of(drinks.amountHt).round().toFixed() : null,
    "Boissons consommées (entre deux inventaires, sinon achats datés), proratisées",
    r.beverageCostRatio,
    r.beverageCostRatio.warnings,
  );
  const lossFig: Figure = {
    ...base,
    key: "losses",
    label: "Pertes",
    unit: "EUR",
    value: losses.amountHt === null ? null : Money.of(losses.amountHt).round().toFixed(),
    status: losses.amountHt === null ? "missing" : "estimated",
    reliability: losses.amountHt === null ? "none" : losses.unvalued ? "low" : "high",
    formula:
      "Somme des pertes déclarées en stock (quantité × coût d'achat connu), hors retours fournisseur et pertes annulées",
    sources: ["Pertes déclarées dans Achats › Stock"],
    lastSyncAt: losses.lastAt,
    evidence: [],
    warnings: [
      ...(losses.amountHt === null ? ["Aucune perte déclarée sur la période."] : []),
      ...(losses.unvalued
        ? [
            `${pluriel(losses.unvalued, "perte sans prix d'achat connu, non comptée", "pertes sans prix d'achat connu, non comptées")} dans le montant.`,
          ]
        : []),
      "Les pertes font déjà partie du coût d'achat : ce montant les montre à part, il ne s'y ajoute pas.",
    ],
  };
  const profit: Figure = {
    ...r.operatingResult,
    key: "profit_before_tax",
    label: "Bénéfice avant impôt",
    value: before ? before.round().toFixed() : null,
    warnings: [
      ...r.operatingResult.warnings.filter((w) => !w.startsWith("Estimation de gestion")),
      "Estimation de gestion : ne remplace pas le résultat comptable établi dans Pennylane.",
    ],
  };
  return [
    { key: "revenue", amount: revenue, share: null, lowerIsBetter: false },
    { key: "profit", amount: profit, share: shareOf(profit, base), lowerIsBetter: false },
    { key: "gross_margin", amount: grossMargin, share: shareOf(grossMargin, base), lowerIsBetter: false },
    { key: "payroll", amount: payrollFig, share: shareOf(payrollFig, base), lowerIsBetter: true },
    { key: "purchases", amount: purchases, share: shareOf(purchases, base), lowerIsBetter: true },
    // Repère du métier : food cost en % du CA nourriture, liquide en % du CA boissons, quand la caisse donne les catégories.
    split?.foodHt && split.drinksHt
      ? {
          key: "food",
          amount: foodFig,
          share: shareOf(foodFig, { ...base, value: split.foodHt }, "CA nourriture"),
          shareBase: "CA nourriture",
          lowerIsBetter: true,
        }
      : { key: "food", amount: foodFig, share: shareOf(foodFig, base), lowerIsBetter: true },
    split?.foodHt && split.drinksHt
      ? {
          key: "drinks",
          amount: drinksFig,
          share: shareOf(drinksFig, { ...base, value: split.drinksHt }, "CA boissons"),
          shareBase: "CA boissons",
          lowerIsBetter: true,
        }
      : { key: "drinks", amount: drinksFig, share: shareOf(drinksFig, base), lowerIsBetter: true },
    { key: "losses", amount: lossFig, share: shareOf(lossFig, base), lowerIsBetter: true },
  ];
}

/** Libellé d'année d'une période (« 2025 », ou « 2025-26 » à cheval). */
export const yearLabel = (p: { from: string; to: string }) =>
  p.from.slice(0, 4) === p.to.slice(0, 4) ? p.from.slice(0, 4) : `${p.from.slice(0, 4)}-${p.to.slice(2, 4)}`;
