import { DomainError } from "@/lib/errors";
/** Erreur métier des automatisations (règles, brouillons) : message affiché tel quel à l'utilisateur. */
export class AutomationError extends DomainError {}
