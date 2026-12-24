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
  /** Quelqu'un d'autre a écrit entre-temps : la page doit se remettre à jour avant de recommencer. */
  | "conflit"
  /** Écriture dans un mois clôturé (Finance › Clôtures). */
  | "mois_clos";

export type DomainErrorOptions = ErrorOptions & { code?: DomainErrorCode };

/**
 * « Charge introuvable. » laisse la personne sans suite (audit 360°, Aide, tour 10) : la fiche a été retirée ou changée
 * depuis l'ouverture de la page. Un message qui explique déjà (deux-points, seconde phrase) reste tel quel.
 */
const SEC = /^[^.:]*\bintrouvables?\b[^.:]*\.$/;
const avecSuite = (m?: string) => (m && SEC.test(m) ? `${m} Rechargez la page : elle a changé entre-temps.` : m);

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  constructor(message?: string, options?: DomainErrorOptions) {
    super(avecSuite(message), options?.cause === undefined ? undefined : { cause: options.cause });
    this.code = options?.code ?? "refus";
  }
}

/** Ressource absente ou hors de l'organisation. */
export class NotFoundError extends DomainError {
  constructor(message?: string, options?: Omit<DomainErrorOptions, "code">) {
    super(message, { ...options, code: "introuvable" });
  }
}

/**
 * Identifiant qui n'a pas la forme attendue (vide, texte au lieu d'un uuid : envoi fabriqué, K-864) : PostgreSQL refuse la
 * requête (code 22P02). Rien ne peut correspondre, c'est une ressource introuvable, pas une panne.
 */
export function isMalformedId(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && typeof x === "object" && i < 4; x = (x as { cause?: unknown }).cause, i++)
    if ((x as { code?: unknown }).code === "22P02") return true;
  return false;
}
