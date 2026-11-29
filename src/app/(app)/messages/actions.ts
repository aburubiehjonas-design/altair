"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MessagingError, leaveConversation, sendMessage, setMessageEmails, startConversation } from "@/lib/services/messaging";
import type { FormState } from "@/components/ui/action-form";

function fail(e: unknown): FormState {
  if (e instanceof MessagingError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[messagerie]", e);
  return { status: "error", message: "Erreur technique : message non envoyé." };
}

export async function sendMessageAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("messages.use");
  const id = String(f.get("conversationId") ?? "");
  try { await sendMessage(s.ctx, id, String(f.get("body") ?? "")); } catch (e) { return fail(e); }
  revalidatePath(`/messages/${id}`);
  revalidatePath("/messages");
  return { status: "success", message: null };
}

export async function startConversationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("messages.use");
  let id: string;
  try {
    id = await startConversation(s.ctx, { userIds: f.getAll("userIds").map(String), title: String(f.get("title") ?? "") });
    const first = String(f.get("body") ?? "").trim();
    if (first) await sendMessage(s.ctx, id, first);
  } catch (e) { return fail(e); }
  redirect(`/messages/${id}`);
}

export async function leaveConversationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("messages.use");
  try { await leaveConversation(s.ctx, String(f.get("conversationId") ?? "")); } catch (e) { return fail(e); }
  redirect("/messages");
}

export async function messageEmailsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("messages.use");
  const on = f.get("on") === "1";
  try { await setMessageEmails(s.ctx, on); } catch (e) { return fail(e); }
  revalidatePath("/messages");
  return { status: "success", message: on ? "Vous serez prévenu(e) par e-mail des messages non lus." : "Plus d'e-mail pour les messages non lus." };
}
