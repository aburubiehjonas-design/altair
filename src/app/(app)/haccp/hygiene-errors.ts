import { ZodError } from "zod";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import type { FormState } from "@/components/ui/action-form";

/**
 * Message d'une erreur des actions Hygiène (nuisibles, personnel, laboratoire).
 * Hors du fichier « use server » depuis la v0.883 : exportée de là, cette aide était elle-même une action serveur que
 * n'importe quel compte pouvait appeler (robot du 23/12, journal rempli de valeurs arbitraires).
 */
export function toHygieneError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp hygiène]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
