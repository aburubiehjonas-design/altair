"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { AccountError, confirmOwnPassword } from "@/lib/services/account/account";
import {
  AccountClosureError,
  cancelAccountClosure,
  requestAccountClosure,
} from "@/lib/services/account/account-closure";
import { ArchiveRequiredError } from "@/lib/services/account/export-archive-gate";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const fail = (e: unknown): FormState => {
  if (e instanceof AccountClosureError || e instanceof ArchiveRequiredError || e instanceof AccountError)
    return { status: "error", message: e.message };
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Seul le propriétaire du compte peut le fermer." };
  console.error("[fermeture de compte]", e);
  return { status: "error", message: "Erreur technique : rien n'a changé. Réessayez dans un instant." };
};

export async function requestClosureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  try {
    // Tout est effacé à la fin du délai : même garde que pour un seul établissement (C18-048).
    await confirmOwnPassword(s.user.id, String(f.get("password") ?? "").slice(0, 256));
    const r = await requestAccountClosure(s.ctx, { confirmName: String(f.get("confirmName") ?? "") });
    revalidatePath("/", "layout");
    return {
      status: "success",
      message: `Fermeture prévue le ${r.eraseOn.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}. Vous pouvez annuler d'ici là.`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelClosureAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage(undefined, { arret: true });
  try {
    await cancelAccountClosure(s.ctx);
    revalidatePath("/", "layout");
    return { status: "success", message: "Fermeture annulée : votre compte reste ouvert." };
  } catch (e) {
    return fail(e);
  }
}
