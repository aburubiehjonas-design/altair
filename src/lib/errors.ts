/**
 * Erreurs métier (audit d'architecture ARC-10, v0.620).
 *
 * Une erreur métier est un refus attendu (« Fournisseur introuvable. », « Ce mois est clôturé… ») dont le message est fait
 * pour l'écran. Toutes les erreurs des services en héritent : les actions la reconnaissent par sa classe et son code, plus
 * jamais par le texte du message. Une autre erreur (base, réseau, bogue) reste une panne : elle remonte.
 */
export type DomainErrorCode =
  /** Refus ordinaire (donnée invalide, règle métier). */
  | "refus"
  /** La ressource n'existe pas ou n'appartient pas à l'organisation : rien n'est modifié. */
  | "introuvable"
  /** Écriture dans un mois clôturé (Finance › Clôtures). */
  | "mois_clos";

export type DomainErrorOptions = ErrorOptions & { code?: DomainErrorCode };

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  constructor(message?: string, options?: DomainErrorOptions) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.code = options?.code ?? "refus";
  }
}

/** Ressource absente ou hors de l'organisation. */
export class NotFoundError extends DomainError {
  constructor(message?: string, options?: Omit<DomainErrorOptions, "code">) {
    super(message, { ...options, code: "introuvable" });
  }
}
