"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { AssistantError, ask, deleteConversation, removeAiKey, saveAiSettings } from "@/lib/services/assistant";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof AssistantError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[intelligence]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}

export async function askAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  let id: string;
  try { id = (await ask(s.ctx, { conversationId: str(f, "c") || null, question: str(f, "q") }, todayParis())).conversationId; } catch (e) { return fail(e); }
  revalidatePath("/intelligence");
  redirect(`/intelligence?c=${id}#fin`);
}

export async function deleteConversationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try { await deleteConversation(s.ctx, str(f, "c")); } catch (e) { return fail(e); }
  revalidatePath("/intelligence");
  redirect("/intelligence");
}

export async function saveAiSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  let r: { ok: boolean; error: string | null };
  try { r = await saveAiSettings(s.ctx, { apiKey: str(f, "apiKey"), monthlyCapUsd: str(f, "cap") }); } catch (e) { return fail(e); }
  revalidatePath("/intelligence", "layout");
  return r.ok ? { status: "success", message: "Clé vérifiée : l'assistant est activé." } : { status: "error", message: `Réglages enregistrés, mais ${r.error ?? "la clé n'a pas pu être vérifiée."}` };
}

export async function removeAiKeyAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try { await removeAiKey(s.ctx); } catch (e) { return fail(e); }
  revalidatePath("/intelligence", "layout");
  return { status: "success", message: "Clé supprimée : l'assistant est désactivé." };
}
