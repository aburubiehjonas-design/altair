import { AccountError, confirmAdminCode } from "@/lib/services/account/account";
import type { FormState } from "@/components/ui/action-form";

/**
 * Code à 6 chiffres redemandé avant un geste grave de l'administration (audit admin AA-07, v0.602) : champ « code » du
 * formulaire. Renvoie l'erreur à afficher, ou null si le code est bon (rien n'est fait avant).
 */
export async function adminCodeError(
  userId: string,
  f: FormData,
  meta: { ip: string | null },
): Promise<FormState | null> {
  try {
    await confirmAdminCode(userId, String(f.get("code") ?? ""), meta);
    return null;
  } catch (e) {
    if (e instanceof AccountError) return { status: "error", message: e.message };
    throw e;
  }
}
