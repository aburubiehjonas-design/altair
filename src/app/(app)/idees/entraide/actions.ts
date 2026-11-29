"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FeedbackError } from "@/lib/services/feedback";
import { addReply, createTopic, hideReply, markSolution, moderateTopic, setAmbassador, topicToIdea } from "@/lib/services/forum";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof FeedbackError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[entraide]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createTopicAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  let id: string;
  try { id = (await createTopic(s.ctx, { category: str(f, "category") as "question", title: str(f, "title"), body: str(f, "body"), module: str(f, "module") })).id; } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  redirect(`/idees/entraide/${id}`);
}

export async function replyAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  try { await addReply(s.ctx, str(f, "id"), { body: str(f, "body") }); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: "Réponse publiée." };
}

export async function solutionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  const reply = str(f, "replyId");
  try { await markSolution(s.ctx, str(f, "id"), reply || null); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: reply ? "Solution retenue : son auteur est remercié." : "Solution retirée." };
}

export async function moderateAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  const field = str(f, "field");
  if (!["pinned", "locked", "hidden"].includes(field)) return { status: "error", message: "Action inconnue." };
  try { await moderateTopic(s.ctx, str(f, "id"), { [field]: str(f, "value") === "1" }); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: "C'est fait." };
}

export async function hideReplyAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  try { await hideReply(s.ctx, str(f, "replyId"), str(f, "value") === "1"); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: str(f, "value") === "1" ? "Réponse masquée." : "Réponse rétablie." };
}

export async function toIdeaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  let id: string;
  try { id = (await topicToIdea(s.ctx, str(f, "id"))).id; } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  redirect(`/idees/${id}?merci=1`);
}

export async function ambassadorAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.manage");
  const on = str(f, "value") === "1";
  try { await setAmbassador(s.ctx, str(f, "userId"), on); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: on ? "Nommé ambassadeur : la personne est prévenue." : "Ce n'est plus un ambassadeur." };
}
