/**
 * Solde d'une demande d'avoir (audit Achats du 20/12/2026, AV-01 à AV-03) : fonctions pures, testées seules.
 *
 * Règle : une demande n'est soldée (« Avoir reçu ») que si les avoirs reçus couvrent tout le montant demandé. Un avoir qui
 * couvre moins laisse la demande ouverte en « Avoir partiel reçu », avec le reste à récupérer ; seul un responsable peut
 * ensuite accepter ce reste comme perdu (décision humaine, motif obligatoire) ou enregistrer le refus du fournisseur.
 * Un avoir supérieur à la demande solde la demande mais reste signalé (montant à vérifier avec le fournisseur).
 */
import { Money } from "@/lib/finance/money";

export type SettlementStatus = "open" | "sent" | "partial" | "accepted";

export interface SettlementInput {
  /** Montant HT demandé au fournisseur. */
  requestedHt: Money;
  /** Avoirs reçus (non annulés), HT. */
  receivedHt: readonly Money[];
  /** La demande est partie chez le fournisseur (date d'envoi connue). */
  sent: boolean;
  /** Un responsable a accepté le montant reçu comme solde (le reste est abandonné). */
  settledByDecision: boolean;
}

export interface Settlement {
  status: SettlementStatus;
  receivedHt: Money;
  /** Reste à récupérer, jamais négatif. */
  remainingHt: Money;
  /** Part reçue au-delà de la demande (0 si aucune). */
  overHt: Money;
}

export function settleCredit(i: SettlementInput): Settlement {
  const received = Money.sum([...i.receivedHt]);
  const diff = i.requestedHt.sub(received);
  const remaining = diff.isNegative() ? Money.zero() : diff;
  const over = diff.isNegative() ? diff.negate() : Money.zero();
  let status: SettlementStatus;
  if (received.isZero()) status = i.sent ? "sent" : "open";
  else if (remaining.isZero() || i.settledByDecision) status = "accepted";
  else status = "partial";
  return { status, receivedHt: received, remainingHt: remaining, overHt: over };
}

/** Normalise un numéro d'avoir pour repérer un même avoir saisi deux fois (« AV 123 » = « av-123 »). */
export const creditNoteKey = (n: string) =>
  n
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
