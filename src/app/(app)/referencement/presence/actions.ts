"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SeoError } from "@/lib/services/marketing/seo";
import { copyPresence } from "@/lib/services/marketing/presence";
import { COPY_FIELDS, type CopyField } from "@/lib/seo/presence";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** Copie des infos de la fiche Référencement d'un autre établissement (champs cochés). */
export async function copyPresenceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const fields = f.getAll("fields").map(String);
  try {
    const done = await copyPresence(s.ctx, {
      from: String(f.get("from") ?? ""),
      to: String(f.get("to") ?? ""),
      fields,
    });
    revalidatePath("/referencement/presence");
    revalidatePath("/referencement");
    const names = (l: readonly CopyField[]) => l.map((c) => COPY_FIELDS[c].toLocaleLowerCase("fr-FR")).join(", ");
    return {
      status: "success",
      message: `Copié : ${names(done.copied)}.${done.skipped.length ? ` Vide dans l'autre établissement, donc laissé tel quel : ${names(done.skipped)}.` : ""}`,
    };
  } catch (e) {
    if (e instanceof SeoError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[présence]", e);
    return { status: "error", message: "Erreur technique : rien n'a été copié. Réessayez dans un instant." };
  }
}
