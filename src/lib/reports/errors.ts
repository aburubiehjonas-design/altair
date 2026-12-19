import { DomainError } from "@/lib/errors";
/** Erreur métier des rapports (message affiché tel quel) : partagée par le rapport de gestion et le rapport de fermeture. */
export class ReportError extends DomainError {}
