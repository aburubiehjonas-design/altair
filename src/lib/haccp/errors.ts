import { DomainError } from "@/lib/errors";
export class HaccpError extends DomainError {}
/** Trop de lignes pour un seul dossier : la période doit être découpée. */
export class DossierTooLargeError extends HaccpError {}
