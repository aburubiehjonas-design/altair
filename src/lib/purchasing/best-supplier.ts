/**
 * Chez qui commander (v0.196, FIN-PURCH-012) : pour un produit, l'offre la moins chère ramenée à la même base (kg, L ou unité)
 * parmi les fournisseurs qui peuvent livrer à temps, et la livraison la plus proche. Au panier, un fournisseur sous son minimum
 * de commande se voit proposer de déplacer ses produits chez un autre fournisseur qui les vend aussi et qui a atteint le sien.
 * Estimation de gestion : la personne choisit, rien ne part sans sa validation.
 */
import { D } from "@/lib/finance";

export interface RankableOffer {
  supplierId: string;
  /** Prix ramené à la base de comparaison (null = unité incompatible). */
  normalized: D | null;
  /** Livraison possible si l'on commande maintenant (null = aucune dans les 3 semaines). */
  delivery: string | null;
}

export interface OfferRanking {
  /** Moins cher parmi ceux qui livrent au plus tard à la date voulue (sinon parmi tous ceux qui livrent). */
  cheapest: string | null;
  /** Livraison la plus proche (à prix égal : le moins cher). */
  earliest: string | null;
  /** Écart entre le plus cher et le moins cher comparables (même base), null si moins de deux prix. */
  spread: D | null;
}

export function rankOffers(offers: readonly RankableOffer[], neededBy: string | null = null): OfferRanking {
  const priced = offers.filter((o) => o.normalized !== null && o.delivery !== null);
  const inTime = neededBy ? priced.filter((o) => o.delivery! <= neededBy) : priced;
  const pool = inTime.length ? inTime : priced;
  const byPrice = [...pool].sort(
    (a, b) => a.normalized!.comparedTo(b.normalized!) || a.delivery!.localeCompare(b.delivery!),
  );
  const byDate = offers
    .filter((o) => o.delivery !== null)
    .sort(
      (a, b) =>
        a.delivery!.localeCompare(b.delivery!) ||
        (a.normalized && b.normalized
          ? a.normalized.comparedTo(b.normalized)
          : a.normalized
            ? -1
            : b.normalized
              ? 1
              : 0),
    );
  const prices = priced.map((o) => o.normalized!);
  const spread = prices.length >= 2 ? D.max(...prices).minus(D.min(...prices)) : null;
  return { cheapest: byPrice[0]?.supplierId ?? null, earliest: byDate[0]?.supplierId ?? null, spread };
}

export interface CartLineForAdvice {
  itemId: string;
  name: string;
  supplierId: string;
  /** Montant HT de la ligne chez le fournisseur choisi. */
  amountHt: D;
  /** Montant HT de la même quantité chez chacun des autres fournisseurs qui vendent le produit. */
  alternatives: { supplierId: string; amountHt: D }[];
}

export interface MinimumAdvice {
  /** Fournisseur sous son minimum. */
  supplierId: string;
  missing: D;
  moves: { itemId: string; name: string; to: string; extraHt: D }[];
}

/**
 * Fournisseurs du panier sous leur minimum : pour chacun, produits que l'on peut déplacer chez un fournisseur déjà au-dessus
 * de son minimum (ou sans minimum) qui les vend aussi, avec le surcoût (négatif = économie). Le moins cher d'abord.
 */
export function minimumAdvice(
  lines: readonly CartLineForAdvice[],
  minimums: ReadonlyMap<string, D | null>,
): MinimumAdvice[] {
  const totals = new Map<string, D>();
  for (const l of lines) totals.set(l.supplierId, (totals.get(l.supplierId) ?? new D(0)).plus(l.amountHt));
  const reached = (sid: string) => {
    const min = minimums.get(sid) ?? null;
    return !min || (totals.get(sid) ?? new D(0)).gte(min);
  };
  const out: MinimumAdvice[] = [];
  for (const [sid, total] of totals) {
    const min = minimums.get(sid) ?? null;
    if (!min || total.gte(min)) continue;
    const moves = lines
      .filter((l) => l.supplierId === sid)
      .flatMap((l) => {
        const alt = l.alternatives
          .filter((a) => a.supplierId !== sid && totals.has(a.supplierId) && reached(a.supplierId))
          .sort((a, b) => a.amountHt.comparedTo(b.amountHt))[0];
        return alt
          ? [{ itemId: l.itemId, name: l.name, to: alt.supplierId, extraHt: alt.amountHt.minus(l.amountHt) }]
          : [];
      })
      .sort((a, b) => a.extraHt.comparedTo(b.extraHt));
    out.push({ supplierId: sid, missing: min.minus(total), moves });
  }
  return out;
}

/** Fournisseur vu du panier pour « Plus rapide ailleurs » (v0.695). */
export interface SpeedSupplier {
  /** Livraison possible en commandant maintenant (heure limite comprise) ; null = aucune. */
  delivery: string | null;
  /** Date de livraison choisie dans le panier (sinon `delivery`). */
  chosen: string | null;
  /** Franco atteint par le panier actuel chez ce fournisseur (true sans franco). Pour un fournisseur absent du panier : franco nul. */
  francoReached: boolean;
  /** Minimum en euros HT, pour savoir si la ligne déplacée suffit à l'atteindre (null : pas de franco, ou franco en bouteilles/litres). */
  francoEur: D | null;
  /** Franco dans une autre unité (bouteilles, litres) : on ne sait pas s'il serait atteint, aucune proposition vers lui. */
  francoOther: boolean;
}

export interface FasterMove {
  itemId: string;
  name: string;
  from: string;
  to: string;
  /** Livraison chez le nouveau fournisseur. */
  delivery: string;
  /** Surcoût HT (négatif = moins cher). */
  extraHt: D;
  /** Pourquoi : la commande actuelle attend son franco, ou arrive plus tard. */
  reason: "franco" | "plus_tard";
}

/**
 * Plus rapide ailleurs (v0.695, demande de Jonas du 20/12/2026) : pour chaque ligne du panier, le même produit (même fiche,
 * offre chez un autre fournisseur, même si la référence diffère) chez un fournisseur qui livre plus tôt, ou aussi tôt alors que la
 * commande actuelle attend son franco. Le fournisseur proposé doit pouvoir partir : sans franco, franco déjà atteint, ou atteint avec
 * cette ligne. Le plus tôt d'abord, puis le moins cher. Rien n'est déplacé sans clic : on affiche le surcoût.
 */
export function fasterAdvice(
  lines: readonly CartLineForAdvice[],
  suppliers: ReadonlyMap<string, SpeedSupplier>,
): FasterMove[] {
  const totals = new Map<string, D>();
  for (const l of lines) totals.set(l.supplierId, (totals.get(l.supplierId) ?? new D(0)).plus(l.amountHt));
  const out: FasterMove[] = [];
  for (const l of lines) {
    const cur = suppliers.get(l.supplierId);
    if (!cur) continue;
    const curDate = cur.chosen ?? cur.delivery;
    const waiting = !cur.francoReached;
    const best = l.alternatives
      .flatMap((a) => {
        const s = suppliers.get(a.supplierId);
        if (!s || a.supplierId === l.supplierId || !s.delivery) return [];
        const earlier = curDate === null || s.delivery < curDate;
        const sameButFree = waiting && curDate !== null && s.delivery <= curDate;
        if (!earlier && !sameButFree) return [];
        if (s.francoOther && !s.francoReached) return [];
        const after = (totals.get(a.supplierId) ?? new D(0)).plus(a.amountHt);
        if (!s.francoReached && s.francoEur && after.lt(s.francoEur)) return [];
        return [{ a, s, reason: earlier && !waiting ? ("plus_tard" as const) : ("franco" as const) }];
      })
      .sort((x, y) => x.s.delivery!.localeCompare(y.s.delivery!) || x.a.amountHt.comparedTo(y.a.amountHt))[0];
    if (best)
      out.push({
        itemId: l.itemId,
        name: l.name,
        from: l.supplierId,
        to: best.a.supplierId,
        delivery: best.s.delivery!,
        extraHt: best.a.amountHt.minus(l.amountHt),
        reason: best.reason,
      });
  }
  return out;
}
