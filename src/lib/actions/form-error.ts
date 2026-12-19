import { ZodError } from "zod";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";

/**
 * Traduit un refus attendu en retour de formulaire (ARC-10) : erreur métier (`DomainError`, permission comprise) ou saisie
 * invalide (Zod). Renvoie null pour une panne, que l'action journalise puis remplace par son message technique.
 */
export function refusalState(e: unknown): FormState | null {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  return null;
}
