import { D } from "@/lib/finance";
import { unitCount } from "@/lib/format/quantite";

/**
 * Ce qu'il reste à commander une fois retiré ce qui est déjà en livraison (CMD-363), comme dans Commander : sans cela, l'écran
 * Stock conseillait de commander une seconde fois un produit déjà attendu. `left` null : pas de stock cible, ou stock inconnu.
 */
export function orderNeed(toOrder: D | null, incoming: D | undefined): { left: D | null; incoming: D | null } {
  return {
    left: toOrder && D.max(toOrder.minus(incoming ?? 0), 0),
    incoming: incoming?.gt(0) ? incoming : null,
  };
}

/** « Commander 4 kg pour revenir au stock cible. 6 kg déjà en livraison. » */
export function orderNeedText(toOrder: D | null, incoming: D | undefined, unit: string): string {
  const need = orderNeed(toOrder, incoming);
  const coming = need.incoming ? `${unitCount(need.incoming, unit)} déjà en livraison` : null;
  if (!need.left)
    return `${coming ? `${coming}. ` : ""}Définissez un stock cible pour obtenir la quantité à commander.`;
  if (need.left.gt(0))
    return `Commander ${unitCount(need.left, unit)} pour revenir au stock cible${coming ? `, en plus de ${coming}` : ""}.`;
  return coming ? `${coming} : rien de plus à commander.` : "Rien à commander.";
}
