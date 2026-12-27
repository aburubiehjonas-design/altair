import { DomainError, type DomainErrorOptions } from "@/lib/errors";
/**
 * Refus d'un écran HACCP. La suite ajoutée par `DomainError` dit « Rechargez la page » : la tablette de cuisine n'a pas de
 * bouton pour recharger, on dit de rouvrir la page (C01-379).
 */
export class HaccpError extends DomainError {
  constructor(message?: string, options?: DomainErrorOptions) {
    super(message, options);
    this.message = this.message.replace("Rechargez la page", "Rouvrez la page");
  }
}
/** Trop de lignes pour un seul dossier : la période doit être découpée. */
export class DossierTooLargeError extends HaccpError {}
