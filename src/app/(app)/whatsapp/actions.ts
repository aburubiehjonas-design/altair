"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { saveContactPhone } from "@/lib/services/marketing/whatsapp";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function contactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let phone;
  try {
    phone = await saveContactPhone(s.ctx, str(f, "establishmentId"), str(f, "phone"));
  } catch (e) {
    if (e instanceof DomainError) return { status: "error", message: e.message };
    console.error("[whatsapp]", e);
    return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
  }
  revalidatePath("/whatsapp");
  return {
    status: "success",
    message: phone ? "Numéro enregistré : le bouton apparaît sur votre page de réservation." : "Bouton retiré.",
  };
}
