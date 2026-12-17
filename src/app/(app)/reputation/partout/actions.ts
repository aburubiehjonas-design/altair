"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PlatformError,
  confirmPage,
  recordRating,
  savePlatform,
  setQrMode,
} from "@/lib/services/marketing/review-platforms";
import { ReviewError, addReview } from "@/lib/services/marketing/reputation";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PlatformError || e instanceof ReviewError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[notes partout]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/reputation", "layout");

export async function ratingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    await recordRating(
      s.ctx,
      str(f, "establishmentId"),
      str(f, "platform"),
      { rating: str(f, "rating"), count: str(f, "count") },
      todayParis(),
    );
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Note à jour." };
}

export async function platformLinksAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    await savePlatform(s.ctx, str(f, "establishmentId"), str(f, "platform"), {
      pageUrl: str(f, "pageUrl"),
      reviewUrl: str(f, "reviewUrl"),
      inQr: f.get("inQr") === "on",
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Liens enregistrés." };
}

/** « C'est ma page » ou lien collé : page enregistrée, lien d'avis déduit. */
export async function confirmPageAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    await confirmPage(s.ctx, str(f, "establishmentId"), str(f, "platform"), str(f, "pageUrl"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Page enregistrée." };
}

export async function qrModeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    await setQrMode(s.ctx, str(f, "establishmentId"), str(f, "mode"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "QR code mis à jour." };
}

/** Avis reçu ailleurs que sur Google : enregistré, puis ouvert avec sa réponse prête à copier. */
export async function pastedReviewAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  let id: string;
  try {
    const r = await addReview(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        source: str(f, "source") as "google",
        reviewedOn: todayParis(),
        rating: str(f, "rating"),
        author: str(f, "author"),
        text: str(f, "text"),
      },
      todayParis(),
    );
    id = r.id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/reputation/${id}`);
}
