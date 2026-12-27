import { pushTo } from "@/lib/cache/memo";
import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";

/**
 * Matrice de menu engineering (FIN-MENU-001, méthode Kasavana et Smith).
 * Par groupe (type de plat) : popularité = part des ventes comparée à 70 % de la part équitable (0,70 ÷ n) ;
 * marge = marge unitaire comparée à la marge unitaire moyenne pondérée par les ventes (ΣM ÷ ΣN).
 * Égalité avec un seuil = « haute ». Marge sur coût matière au prix actuel : estimation de gestion, pas un résultat comptable.
 */

export const MENU_QUADRANTS = [
  {
    code: "star",
    label: "Étoile",
    plural: "Étoiles",
    popular: true,
    highMargin: true,
    advice: "Populaire et rentable : garder, soigner la régularité et mettre en avant.",
  },
  {
    code: "plowhorse",
    label: "Cheval de labour",
    plural: "Chevaux de labour",
    popular: true,
    highMargin: false,
    advice: "Populaire mais peu rentable : revoir le prix, la portion ou le coût des ingrédients.",
  },
  {
    code: "puzzle",
    label: "Énigme",
    plural: "Énigmes",
    popular: false,
    highMargin: true,
    advice: "Rentable mais peu vendu : repositionner sur la carte, renommer ou faire promouvoir par la salle.",
  },
  {
    code: "dog",
    label: "Poids mort",
    plural: "Poids morts",
    popular: false,
    highMargin: false,
    advice: "Peu vendu et peu rentable : retirer ou retravailler.",
  },
] as const;
export type MenuQuadrant = (typeof MENU_QUADRANTS)[number]["code"];
export const quadrantOf = (popular: boolean, highMargin: boolean): MenuQuadrant =>
  MENU_QUADRANTS.find((q) => q.popular === popular && q.highMargin === highMargin)!.code;

/** Règle des 70 % : un produit est populaire si sa part atteint 70 % de la part équitable du groupe. */
export const POPULARITY_FACTOR = new D("0.7");
/** Nombre minimum de produits classables pour classer un groupe. */
export const MENU_MIN_GROUP = 2;

export interface MenuProductInput {
  key: string;
  label: string;
  group: string;
  quantity: DecimalInput;
  revenueHt: DecimalInput;
  unitCost: Money | null;
}
export interface MenuItemResult {
  key: string;
  label: string;
  group: string;
  quantity: D;
  revenueHt: Money;
  /** Prix moyen net HT = CA HT ÷ quantité (après remises ; les offerts le font baisser). */
  unitPrice: Money;
  unitCost: Money | null;
  share: D | null;
  unitMargin: Money | null;
  totalMargin: Money | null;
  quadrant: MenuQuadrant | null;
  reason?: string;
}
export interface MenuGroupResult {
  group: string;
  n: number;
  /** null si le groupe n'est pas classable (moins de MENU_MIN_GROUP produits classables). */
  popularityThreshold: D | null;
  marginThreshold: Money | null;
  totalQuantity: D;
  totalMargin: Money | null;
  items: MenuItemResult[];
}

export function classifyMenu(products: readonly MenuProductInput[]): {
  groups: MenuGroupResult[];
  excluded: { key: string; label: string; group: string; reason: string }[];
} {
  const excluded: { key: string; label: string; group: string; reason: string }[] = [];
  const byGroup = new Map<string, MenuItemResult[]>();
  for (const p of products) {
    const n = toDecimal(p.quantity, "quantité");
    if (n.lte(0)) {
      excluded.push({ key: p.key, label: p.label, group: p.group, reason: "aucune vente nette sur la période" });
      continue;
    }
    const revenue = Money.of(p.revenueHt);
    const unitPrice = revenue.div(n);
    const item: MenuItemResult = {
      key: p.key,
      label: p.label,
      group: p.group,
      quantity: n,
      revenueHt: revenue,
      unitPrice,
      unitCost: p.unitCost,
      share: null,
      unitMargin: p.unitCost ? unitPrice.sub(p.unitCost) : null,
      totalMargin: null,
      quadrant: null,
      ...(p.unitCost ? {} : { reason: "non classé : coût incomplet" }),
    };
    if (item.unitMargin) item.totalMargin = item.unitMargin.mul(n);
    pushTo(byGroup, p.group, item);
  }
  const groups: MenuGroupResult[] = [];
  for (const [group, items] of byGroup) {
    const classable = items.filter((i) => i.unitCost !== null);
    const totalN = classable.reduce((a, i) => a.plus(i.quantity), new D(0));
    const totalM = classable.length ? Money.sum(classable.map((i) => i.totalMargin!)) : null;
    const n = classable.length;
    for (const i of classable) i.share = i.quantity.div(totalN);
    if (n < MENU_MIN_GROUP) {
      for (const i of classable) i.reason = "non classé : moins de 2 produits classables dans ce groupe";
      groups.push({
        group,
        n,
        popularityThreshold: null,
        marginThreshold: null,
        totalQuantity: totalN,
        totalMargin: totalM,
        items: sortItems(items),
      });
      continue;
    }
    const pop = POPULARITY_FACTOR.div(n);
    const avgMargin = totalM!.div(totalN);
    for (const i of classable) i.quadrant = quadrantOf(i.share!.gte(pop), i.unitMargin!.amount.gte(avgMargin.amount));
    groups.push({
      group,
      n,
      popularityThreshold: pop,
      marginThreshold: avgMargin,
      totalQuantity: totalN,
      totalMargin: totalM,
      items: sortItems(items),
    });
  }
  return { groups, excluded };
}

const sortItems = (xs: MenuItemResult[]) =>
  xs.sort((a, b) => b.quantity.comparedTo(a.quantity) || a.label.localeCompare(b.label, "fr"));
