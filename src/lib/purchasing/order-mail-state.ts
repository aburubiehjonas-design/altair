/**
 * Ce que le fournisseur a vraiment reçu d'une commande (audit Achats du 18/12/2026, AC-01 et AC-02, v0.587).
 *
 * Avant : une commande validée s'affichait « Envoyée » et « E-mail envoyé » dès que l'e-mail était mis en file, même quand
 * le fournisseur n'avait pas d'adresse ou que l'envoi échouait ensuite (quota, refus du serveur). Le cuisinier croyait la
 * commande partie. Ici, l'état se lit dans la file d'envoi (email_outbox) :
 * - « À transmettre » : aucun e-mail n'est parti (pas d'adresse, pas de boîte, limite d'envoi) et le fournisseur n'a pas
 *   confirmé : il faut lui transmettre le bon soi-même (téléphone, bon à télécharger) ;
 * - « E-mail en cours d'envoi » : en file, éventuellement avec un nouvel essai prévu après une erreur ;
 * - « E-mail parti » : au moins une adresse du fournisseur a reçu l'e-mail (accepté par le serveur d'envoi) ;
 * - « E-mail non parti » : tous les essais ont échoué.
 * Une commande que le fournisseur a confirmée (ou déjà livrée) n'a plus rien à transmettre.
 */

export type OrderMailKind = "a_transmettre" | "en_cours" | "parti" | "echec";

export interface OutboxRow {
  status: string;
  toEmail: string;
  sentAt: Date | null;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: Date | null;
}

export interface OrderMailState {
  kind: OrderMailKind;
  /** Adresses qui ont reçu l'e-mail (parti), ou visées (en cours, échec). */
  to: string | null;
  /** Heure de départ (parti). */
  at: Date | null;
  /** Dernière erreur du serveur d'envoi (en cours après un échec, échec). */
  error: string | null;
  /** Prochain essai prévu (en cours). */
  next: Date | null;
}

export const ORDER_MAIL_LABELS: Record<OrderMailKind, string> = {
  a_transmettre: "À transmettre",
  en_cours: "E-mail en cours d'envoi",
  parti: "E-mail parti",
  echec: "E-mail non parti",
};

export const ORDER_MAIL_TONES: Record<OrderMailKind, "warning" | "neutral" | "success" | "danger"> = {
  a_transmettre: "warning",
  en_cours: "neutral",
  parti: "success",
  echec: "danger",
};

/** À faire par quelqu'un : le fournisseur n'a peut-être pas la commande. */
export const needsTransmission = (s: OrderMailState | null | undefined): boolean =>
  s?.kind === "a_transmettre" || s?.kind === "echec";

export function orderMailState(
  o: {
    status: string;
    number: string | null;
    emailedTo: string | null;
    emailedAt: Date | null;
  },
  rows: readonly OutboxRow[] | null | undefined,
): OrderMailState | null {
  if (!o.number || !["sent", "confirmed", "received"].includes(o.status)) return null;
  const list = rows ?? [];
  if (list.length) {
    const sent = list.filter((r) => r.status === "envoye");
    if (sent.length) {
      const at = sent.reduce<Date | null>((m, r) => (r.sentAt && (!m || r.sentAt > m) ? r.sentAt : m), null);
      return { kind: "parti", to: sent.map((r) => r.toEmail).join(", "), at, error: null, next: null };
    }
    const to = list.map((r) => r.toEmail).join(", ");
    const lastError = list.find((r) => r.lastError)?.lastError ?? null;
    if (list.every((r) => r.status === "echec")) {
      // Déjà confirmée ou livrée : le fournisseur l'a eue autrement (téléphone), rien à signaler.
      if (o.status !== "sent") return null;
      return { kind: "echec", to, at: null, error: lastError, next: null };
    }
    const next = list.reduce<Date | null>(
      (m, r) => (r.status === "en_attente" && r.nextAttemptAt && (!m || r.nextAttemptAt < m) ? r.nextAttemptAt : m),
      null,
    );
    return { kind: "en_cours", to, at: null, error: lastError, next };
  }
  // Commandes d'avant le suivi (v0.587) : on ne connaît que la mise en file.
  if (o.emailedTo) return { kind: "parti", to: o.emailedTo, at: o.emailedAt, error: null, next: null };
  if (o.status !== "sent") return null;
  return { kind: "a_transmettre", to: null, at: null, error: null, next: null };
}
