"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReviewError, addReview, deleteReview, importReviews, saveNote, saveReply, saveSettings } from "@/lib/services/reputation";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { redirect } from "next/navigation";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReviewError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[réputation]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/reputation", "layout");

export async function addReviewAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try {
    await addReview(s.ctx, { establishmentId: str(f, "establishmentId"), source: str(f, "source") as "google", reviewedOn: str(f, "reviewedOn"), rating: str(f, "rating"), author: str(f, "author"), text: str(f, "text"), url: str(f, "url") }, todayParis());
  } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Avis enregistré." };
}

export async function importReviewsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Choisissez un fichier CSV." };
  try {
    const r = await importReviews(s.ctx, str(f, "establishmentId"), await file.text(), str(f, "source"), todayParis());
    refresh();
    const errs = r.errors.length ? ` ${r.errors.length} ligne(s) refusée(s) : ${r.errors.slice(0, 3).map((e) => `ligne ${e.line}, ${e.message.toLowerCase()}`).join(" ; ")}${r.errors.length > 3 ? "…" : ""}` : "";
    return { status: r.added || !r.errors.length ? "success" : "error", message: `${r.added} avis ajouté(s), ${r.duplicates} déjà présent(s).${errs}` };
  } catch (e) { return fail(e); }
}

export async function replyAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await saveReply(s.ctx, str(f, "id"), str(f, "reply")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: str(f, "reply").trim() ? "Réponse enregistrée comme publiée." : "Réponse retirée." };
}

export async function noteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await saveNote(s.ctx, str(f, "id"), str(f, "note")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Note interne enregistrée." };
}

export async function deleteReviewAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await deleteReview(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  refresh();
  redirect("/reputation");
}

export async function settingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reviews.manage");
  try { await saveSettings(s.ctx, str(f, "establishmentId"), { reviewUrl: str(f, "reviewUrl"), signature: str(f, "signature") }); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Réglages enregistrés." };
}
