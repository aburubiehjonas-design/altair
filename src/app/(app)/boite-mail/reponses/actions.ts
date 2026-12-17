"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  MailReplyError,
  createReplyTemplate,
  createReplyTemplateFromPreset,
  deleteReplyTemplate,
  discardReplyDraft,
  sendReplyDraft,
  updateReplyTemplate,
} from "@/lib/services/marketing/mail-replies";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("mail.manage");
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof MailReplyError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[réponses mail]", e);
    return { status: "error", message: "Erreur technique : rien n'a été envoyé ni enregistré." };
  }
  revalidatePath("/boite-mail", "layout");
  return { status: "success", message };
}
const template = (f: FormData) => ({
  name: str(f, "name"),
  category: str(f, "category"),
  keyword: str(f, "keyword"),
  subject: str(f, "subject"),
  body: str(f, "body"),
  active: f.get("active") === "on",
});

export async function sendReplyAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await sendReplyDraft(ctx, str(f, "id"), { subject: str(f, "subject"), body: str(f, "body") });
    return "Réponse envoyée.";
  });
}
export async function discardReplyAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await discardReplyDraft(ctx, str(f, "id"));
    return "Brouillon écarté : rien n'est envoyé.";
  });
}
export async function saveTemplateAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    const id = str(f, "id");
    if (id) {
      await updateReplyTemplate(ctx, id, template(f));
      return "Modèle enregistré.";
    }
    await createReplyTemplate(ctx, template(f));
    return "Modèle créé : les prochains e-mails de cette catégorie recevront un brouillon à relire.";
  });
}
export async function presetTemplateAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await createReplyTemplateFromPreset(ctx, str(f, "code"));
    return "Modèle ajouté, modifiable ci-dessous.";
  });
}
export async function deleteTemplateAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await deleteReplyTemplate(ctx, str(f, "id"));
    return "Modèle supprimé.";
  });
}
