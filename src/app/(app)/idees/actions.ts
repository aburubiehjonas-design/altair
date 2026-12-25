"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage, requestMeta } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FeedbackError, addComment, submitFeedback, withdrawFeedback } from "@/lib/services/core/feedback";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof FeedbackError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[demandes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été envoyé. Réessayez dans un instant." };
}

export async function submitFeedbackAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  const file = f.get("screenshot");
  let id: string;
  try {
    const shot = file instanceof File && file.size > 0 ? await octetsRecus(file) : null;
    const r = await submitFeedback(
      s.ctx,
      {
        kind: str(f, "kind") as "idee",
        title: str(f, "title"),
        body: str(f, "body"),
        establishmentId: str(f, "establishmentId"),
        pagePath: str(f, "pagePath"),
      },
      shot,
      { userAgent: (await requestMeta()).userAgent },
    );
    id = r.id;
    r.mailOrganizations.forEach(deliverAfterResponse);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/idees", "layout");
  redirect(`/idees/${id}?merci=1`);
}

export async function commentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    const r = await addComment(s.ctx, str(f, "id"), { body: str(f, "body") });
    r.mailOrganizations.forEach(deliverAfterResponse);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/idees", "layout");
  return { status: "success", message: "Message envoyé à l'équipe ALTAIR." };
}

export async function withdrawAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    await withdrawFeedback(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/idees", "layout");
  redirect("/idees?retiree=1");
}
