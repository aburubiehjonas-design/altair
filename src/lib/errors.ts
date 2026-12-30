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
/** « Mois invalide. », « Produit inconnu. » : même impasse, environ 160 messages (tour 17). */
const MAL_LU = /^[^.:,;(«]*\b(invalides?|illisibles?)\.$/;
const PAS_RECONNU = /^[^.:,;(«]*\binconnue?s?\.$/;
/** Ajoute la marche à suivre à un message qui s'arrête au constat. */
const avecSuite = <T extends string | undefined>(m: T): T | string => {
  if (!m) return m;
  if (SEC.test(m)) return `${m} Rechargez la page : elle a changé entre-temps.`;
  if (MAL_LU.test(m)) return `${m} Vérifiez cette case, puis recommencez.`;
  if (PAS_RECONNU.test(m)) return `${m} Rechargez la page, puis recommencez.`;
  return m;
};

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

/** Plus de place sur le serveur, ou trop de fichiers en un jour (db/garde-fichiers.ts) : passager, à renvoyer plus tard. */
export class FichiersEnTropError extends DomainError {}

/**
 * Identifiant qui n'a pas la forme attendue (vide, texte au lieu d'un uuid : envoi fabriqué, K-864) : PostgreSQL refuse la
 * requête (code 22P02). Rien ne peut correspondre, c'est une ressource introuvable, pas une panne.
 */
export function isMalformedId(e: unknown): boolean {
  return hasPgCode(e, ["22P02"]);
}

/** L'erreur vient-elle de PostgreSQL avec l'un de ces codes, même enveloppée ? */
export function hasPgCode(e: unknown, codes: readonly string[]): boolean {
  for (let x: unknown = e, i = 0; x && typeof x === "object" && i < 4; x = (x as { cause?: unknown }).cause, i++)
    if (codes.includes(String((x as { code?: unknown }).code))) return true;
  return false;
}

/**
 * Deux fiches pour la même place : refus d'une clé unique (23505), de celle-ci si elle est nommée. Reconnu au code, jamais au
 * texte : le message d'une panne contient les valeurs envoyées, et un prix ou un code-barres pouvait y ressembler (C03-336).
 */
export function isDuplicate(e: unknown, constraint?: string): boolean {
  if (!hasPgCode(e, ["23505"])) return false;
  if (!constraint) return true;
  for (let x: unknown = e, i = 0; x && typeof x === "object" && i < 4; x = (x as { cause?: unknown }).cause, i++)
    if ((x as { constraint?: unknown }).constraint === constraint) return true;
  return false;
}

/** Refus attendu (règle, droit, fiche absente, saisie ou identifiant mal formé), par opposition à une panne. */
export const estRefus = (e: unknown): boolean =>
  e instanceof DomainError || (e as Error | null)?.name === "ZodError" || isMalformedId(e);

/**
 * Pour un `catch` qui écarte un refus attendu (« hors périmètre », « mois clos ») : une panne repart, au lieu de passer pour ce
 * refus (C12-090).
 */
export function seulementRefus(e: unknown): void {
  if (!estRefus(e)) throw e;
}

/**
 * Raison d'un échec, à montrer telle quelle à l'écran. Un refus dit pourquoi ; une panne (base, réseau, bogue) part au
 * journal et laisse place à `panne` : son texte contient la requête envoyée à la base et ses valeurs (C13-046).
 */
export function raisonLisible(e: unknown, panne: string): string {
  if (e instanceof DomainError) return e.message;
  // Reconnue par son nom : ce fichier sert aussi aux pages du navigateur, qui n'ont pas besoin de zod pour cela.
  if ((e as Error | null)?.name === "ZodError")
    return avecSuite((e as { issues?: { message: string }[] }).issues?.[0]?.message) ?? panne;
  // Refus écrits en `new Error("…")` par les lecteurs de saisie (montant, date) : jamais ceux qui en enveloppent une autre.
  if (e instanceof Error && e.constructor === Error && e.cause === undefined) return e.message;
  console.error("[panne]", e);
  return panne;
}
