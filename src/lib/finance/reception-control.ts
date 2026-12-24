import { D, toDecimal, type DecimalInput } from "./decimal";

/**
 * Contrôle des quantités et des poids à la réception (FIN-PURCH-007). Toutes les quantités sont en unité de stock
 * (pour un produit au kg ou au L, la quantité est le poids ou le volume).
 * Tolérance null = 0 : tout écart est signalé (aucune valeur inventée).
 */
export type ReceptionLineStatus = "ok" | "ecart" | "donnee_manquante";
export interface ReceptionLineControl {
  receivedGap: D;
  /** (reçu − commandé) ÷ commandé × 100, arrondi à 0,1 ; null si commandé = 0. */
  receivedGapPct: D | null;
  /** facturé − reçu ; null sans facture (Donnée manquante). */
  invoicedGap: D | null;
  /** (facturé − reçu) ÷ reçu × 100 ; null sans facture, ou reçu = 0 et facturé > 0 (« facturé non livré »). */
  invoicedGapPct: D | null;
  receivedOutside: boolean;
  invoicedOutside: boolean;
  /** Reçu = 0 et facturé > 0. */
  invoicedNotDelivered: boolean;
  status: ReceptionLineStatus;
  creditSuggestions: {
    /** facturé − reçu (au prix facturé) si le dépassement est au-delà de la tolérance, sinon 0. */
    erreurQuantite: D;
    /**
     * max(0, commandé − max(reçu, facturé)) au prix commandé si l'écart de réception sort de la tolérance, sinon 0 :
     * jamais deux fois le même kilo.
     */
    manquant: D;
  };
}

const pct = (gap: D, ref: D) => (ref.isZero() ? null : gap.div(ref).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP));

export function receptionLineControl(input: {
  ordered: DecimalInput;
  received: DecimalInput | null;
  /** Arrivé plus tard (reliquat) sur la même facture. */
  receivedLater?: DecimalInput;
  invoiced: DecimalInput | null;
  tolerancePct: DecimalInput | null;
}): ReceptionLineControl {
  const ordered = toDecimal(input.ordered, "quantité commandée");
  const received = input.received === null ? new D(0) : toDecimal(input.received, "quantité reçue");
  const invoiced = input.invoiced === null ? null : toDecimal(input.invoiced, "quantité facturée");
  const tol = input.tolerancePct === null ? new D(0) : toDecimal(input.tolerancePct, "tolérance");
  const outside = (gap: D, ref: D) => gap.abs().gt(ref.abs().times(tol).div(100));

  const receivedGap = received.minus(ordered);
  const receivedOutside = outside(receivedGap, ordered);
  const delivered = received.plus(toDecimal(input.receivedLater ?? "0", "quantité reçue en reliquat"));
  const invoicedGap = invoiced === null ? null : invoiced.minus(delivered);
  const invoicedNotDelivered = invoiced !== null && delivered.isZero() && invoiced.gt(0);
  const invoicedOutside = invoicedGap !== null && (invoicedNotDelivered || outside(invoicedGap, delivered));
  const status: ReceptionLineStatus =
    receivedOutside || invoicedOutside ? "ecart" : invoiced === null ? "donnee_manquante" : "ok";
  const erreurQuantite = invoicedGap !== null && invoicedGap.gt(0) && invoicedOutside ? invoicedGap : new D(0);
  // Manquant proposé seulement si l'écart de réception sort de la tolérance (une ligne « OK » ne génère aucune demande).
  const manquant = receivedOutside ? D.max(new D(0), ordered.minus(D.max(received, invoiced ?? received))) : new D(0);
  return {
    receivedGap,
    receivedGapPct: pct(receivedGap, ordered),
    invoicedGap,
    invoicedGapPct: invoicedGap === null || invoicedNotDelivered ? null : pct(invoicedGap, delivered),
    receivedOutside,
    invoicedOutside,
    invoicedNotDelivered,
    status,
    creditSuggestions: { erreurQuantite, manquant },
  };
}
