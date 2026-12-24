import { D, formatUnitPrice } from "@/lib/finance";
import { unitCount } from "@/lib/format/quantite";

/** Fautes de frappe probables, relues avant un envoi qui ne se rattrape pas (« 100 » pour « 10 », virgule oubliée). */

/** Commande : très au-dessus de l'habitude. Trois fois plus arrive un week-end de fête ; cinq fois, presque jamais. */
const ORDER_TIMES = 5;
/** Réception : le bon commandé est connu, l'écart est plus parlant. */
const RECEPTION_TIMES = 3;

const list = (parts: string[]) =>
  parts.slice(0, 3).join(" ; ") +
  (parts.length > 3 ? ` ; et ${parts.length - 3} autre${parts.length > 4 ? "s" : ""}` : "");

/** Question avant d'envoyer le panier, ou null si les quantités ressemblent aux commandes d'avant. */
export function orderDoubt(
  lines: readonly { name: string; unit: string; amount: string; usual: string | null }[],
): string | null {
  const odd = lines.filter((l) => {
    const usual = l.usual === null ? null : new D(l.usual);
    return usual !== null && usual.gt(0) && new D(l.amount).gte(usual.times(ORDER_TIMES));
  });
  if (!odd.length) return null;
  const what = list(
    odd.map((l) => `${l.name}, ${unitCount(l.amount, l.unit)} au lieu de ${unitCount(l.usual!, l.unit)} d'habitude`),
  );
  return `Commander beaucoup plus que d'habitude ? ${what}.`;
}

/** Question avant d'enregistrer une réception, ou null. Quantités et prix dans la même unité que la commande. */
export function receptionDoubt(
  lines: readonly {
    name: string;
    unit: string;
    ordered: string;
    received: string;
    orderedPrice: string;
    receivedPrice: string;
  }[],
): string | null {
  const parts = lines.flatMap((l) => {
    const received = new D(l.received);
    if (received.isZero()) return []; // manquant : ni sa quantité ni son prix ne comptent
    const ordered = new D(l.ordered);
    const before = new D(l.orderedPrice);
    const now = new D(l.receivedPrice);
    const out: string[] = [];
    if (ordered.gt(0) && received.gte(ordered.times(RECEPTION_TIMES)))
      out.push(`${l.name}, ${unitCount(received, l.unit)} reçus pour ${unitCount(ordered, l.unit)} commandés`);
    if (before.gt(0) && now.gt(0) && (now.gte(before.times(RECEPTION_TIMES)) || now.times(RECEPTION_TIMES).lte(before)))
      out.push(`${l.name}, ${formatUnitPrice(now)} au lieu de ${formatUnitPrice(before)}`);
    return out;
  });
  if (!parts.length) return null;
  return `Enregistrer cette réception ? À vérifier d'abord : ${list(parts)}. Elle ne pourra plus être modifiée ensuite.`;
}
