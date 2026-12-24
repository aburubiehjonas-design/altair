"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SeoError } from "@/lib/services/marketing/seo";
import { setChosenKeyword } from "@/lib/services/marketing/keywords";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Ajoute ou retire un mot-clé de « Mes mots-clés » (fiche Référencement). */
export async function toggleKeywordAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const on = str(f, "on") === "1";
  try {
    await setChosenKeyword(s.ctx, { establishmentId: str(f, "establishmentId"), keyword: str(f, "keyword"), on });
  } catch (e) {
    if (e instanceof SeoError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[mots-cles]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/referencement/mots-cles");
  revalidatePath("/referencement");
  return { status: "success", message: on ? "Mot-clé ajouté à vos mots-clés." : "Mot-clé retiré." };
}
