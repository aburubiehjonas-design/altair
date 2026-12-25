"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReviewCardError, saveCardLogo, saveReviewCard } from "@/lib/services/marketing/review-card";
import { PlatformError, setQrMode } from "@/lib/services/marketing/review-platforms";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { ReviewCard } from "@/lib/reputation/review-card";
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
  avant: unknown,
): Promise<{ ok: true; card: ReviewCard } | { ok: false; message: string }> {
  establishmentId = asText(establishmentId);
  const s = await requirePage("reviews.manage");
  try {
    return { ok: true, card: await saveReviewCard(s.ctx, establishmentId, card, undefined, avant) };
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
      await saveCardLogo(s.ctx, establishmentId, await octetsRecus(file));
    }
  } catch (e) {
    return { status: "error", message: fail(e).message };
  }
  revalidatePath("/reputation/lien");
  return { status: "success", message: f.get("remove") === "1" ? "Logo retiré." : "Logo enregistré." };
}

/** QR code d'avis : toujours Google, ou la plateforme qui a le moins d'avis. Le QR déjà imprimé suit le choix. */
export async function qrModeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reviews.manage");
  const mode = String(f.get("mode") ?? "");
  try {
    await setQrMode(s.ctx, String(f.get("establishmentId") ?? ""), mode);
  } catch (e) {
    if (e instanceof PlatformError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[qr avis]", e);
    return {
      status: "error",
      message: "Erreur technique : le choix n'a pas été enregistré. Réessayez dans un instant.",
    };
  }
  revalidatePath("/reputation/lien");
  return {
    status: "success",
    message:
      mode === "google"
        ? "Le QR code mène toujours à Google, même s'il est déjà imprimé."
        : "Le QR code mène à la plateforme qui a le moins d'avis.",
  };
}
