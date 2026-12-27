// Panier partagé entre appareils : règles pures de la synchronisation (chantier appli Commande, 23/12/2026).

import { D } from "@/lib/finance";

export type SyncLine = { itemId: string; supplierId: string; amount: string };

/**
 * Un autre appareil a changé le panier : on garde ses lignes et les nôtres (les nôtres gagnent sur un même produit).
 * `base` = produits que le serveur a pu recevoir de nous : absents de nos lignes, ils ont été retirés ici et ne
 * reviennent pas (audit ChatGPT OPS-09).
 * `seen` = dernier panier commun aux deux appareils : une ligne d'ici restée telle quelle suit le serveur. Retirée ou
 * commandée sur l'autre téléphone, elle ne revient pas dans le panier au premier geste fait ici (tour 99).
 */
export function mergeCarts<L extends SyncLine>(
  server: readonly L[],
  mine: readonly L[],
  base: ReadonlySet<string>,
  seen: readonly SyncLine[] = [],
): L[] {
  const there = new Map(server.map((l) => [l.itemId, l]));
  const agreed = new Map(seen.map((l) => [l.itemId, l]));
  const ours = new Set(mine.map((l) => l.itemId));
  const untouched = (l: L) => {
    const s = agreed.get(l.itemId);
    return s?.supplierId === l.supplierId && s.amount === l.amount;
  };
  return [
    ...server.filter((l) => !ours.has(l.itemId) && !base.has(l.itemId)),
    ...mine.flatMap((l) => (untouched(l) ? (there.get(l.itemId) ?? []) : l)),
  ];
}

/** Même contenu, quel que soit l'ordre des lignes. */
export function sameCart(a: readonly SyncLine[], b: readonly SyncLine[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const key = (l: SyncLine) => `${l.itemId}:${l.supplierId}:${l.amount}`;
  const seen = new Set(a.map(key));
  return b.every((l) => seen.has(key(l)));
}

/**
 * Le panier après un envoi réussi : tout ce qui n'est pas parti. L'envoi peut prendre 45 secondes et « Ajouter d'autres
 * produits » reste ouvert : le panier était vidé d'un bloc, un produit ajouté pendant ce temps disparaissait sans un mot
 * (C12-172). Une quantité augmentée laisse la différence.
 */
export function resteApresEnvoi<L extends SyncLine>(cart: readonly L[], sent: readonly SyncLine[]): L[] {
  const gone = new Map(sent.map((l) => [`${l.itemId}:${l.supplierId}`, l.amount]));
  return cart.flatMap((l) => {
    const amount = gone.get(`${l.itemId}:${l.supplierId}`);
    if (amount === undefined) return [l];
    const more = new D(l.amount || "0").minus(amount || "0");
    return more.gt(0) ? [{ ...l, amount: more.toString() }] : [];
  });
}

/**
 * Quantité tapée au clavier : la valeur à mettre au panier, ou null tant que la saisie n'en est pas une (champ vidé,
 * « 0 », « , » seule). Avant, vider le champ pour taper un autre nombre retirait le produit, et une virgule tapée
 * d'abord faisait tomber la page.
 */
export function typedQuantity(text: string): string | null {
  const v = text.trim().replace(",", ".").replace(/\.$/, "").replace(/^\./, "0.");
  if (!/^\d{1,7}(\.\d{1,4})?$/.test(v) || /^[0.]+$/.test(v)) return null;
  return v.replace(/^0+(?=\d)/, "");
}
