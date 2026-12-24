"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReviewCardError, saveCardLogo, saveReviewCard } from "@/lib/services/marketing/review-card";
import type { FormState } from "@/components/ui/action-form";
import { asForm, asText } from "@/lib/web/action-args";

function fail(e: unknown): { ok: false; message: string } {
  if (e instanceof ReviewCardError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error("[carte d'avis]", e);
  return { ok: false, message: "Erreur technique : la carte n'a pas été enregistrée. Réessayez dans un instant." };
}

/** Enregistre la carte telle qu'elle est à l'écran (après un message du chat, un format, une annulation). */
export async function saveReviewCardAction(
  establishmentId: string,
  card: unknown,
): Promise<{ ok: true } | { ok: false; message: string }> {
  establishmentId = asText(establishmentId);
  const s = await requirePage("reviews.manage");
  try {
    await saveReviewCard(s.ctx, establishmentId, card);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function cardLogoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const establishmentId = String(f.get("establishmentId") ?? "");
  try {
    if (f.get("remove") === "1") await saveCardLogo(s.ctx, establishmentId, "remove");
    else {
      const file = f.get("logo");
      if (!(file instanceof File) || file.size === 0)
        return { status: "error", message: "Choisissez une image de logo." };
      await saveCardLogo(s.ctx, establishmentId, new Uint8Array(await file.arrayBuffer()));
    }
  } catch (e) {
    return { status: "error", message: fail(e).message };
  }
  revalidatePath("/reputation/lien");
  return { status: "success", message: f.get("remove") === "1" ? "Logo retiré." : "Logo enregistré." };
}
