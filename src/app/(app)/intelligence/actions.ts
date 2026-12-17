"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  AssistantError,
  ask,
  deleteConversation,
  removeAiKey,
  saveAiSettings,
} from "@/lib/services/steering/assistant";
import {
  AiActionError,
  applyPriceChange,
  discardAiAction,
  dismissRecommendation,
  markActionDone,
  prepareNegotiation,
  preparePriceChange,
  restoreRecommendation,
  validateNegotiation,
} from "@/lib/services/steering/ai-actions";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof AssistantError || e instanceof AiActionError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[intelligence]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}

export async function askAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  let id: string;
  try {
    id = (await ask(s.ctx, { conversationId: str(f, "c") || null, question: str(f, "q") }, todayParis()))
      .conversationId;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence");
  redirect(`/intelligence?c=${id}#fin`);
}

export async function deleteConversationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try {
    await deleteConversation(s.ctx, str(f, "c"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence");
  redirect("/intelligence");
}

export async function saveAiSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("connect.manage");
  let r: { ok: boolean; error: string | null };
  try {
    r = await saveAiSettings(s.ctx, { apiKey: str(f, "apiKey"), monthlyCapUsd: str(f, "cap") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence", "layout");
  return r.ok
    ? { status: "success", message: "Clé vérifiée : l'assistant est activé." }
    : { status: "error", message: `Réglages enregistrés, mais ${r.error ?? "la clé n'a pas pu être vérifiée."}` };
}

export async function removeAiKeyAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    await removeAiKey(s.ctx);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence", "layout");
  return { status: "success", message: "Clé supprimée : l'assistant est désactivé." };
}

/* ───────── Actions préparées (niveau 2) ───────── */

export async function prepareNegotiationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  let id: string;
  try {
    id = (
      await prepareNegotiation(
        s.ctx,
        { itemId: str(f, "item"), reason: str(f, "reason") as "hausse" | "offre" },
        todayParis(),
      )
    ).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions");
  redirect(`/intelligence/actions/${id}`);
}

export async function validateNegotiationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  const id = str(f, "id");
  try {
    await validateNegotiation(s.ctx, id, { to: str(f, "to"), subject: str(f, "subject"), text: str(f, "text") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions", "layout");
  return { status: "success", message: "E-mail validé : il part dans la file d'envoi Gmail de l'organisation." };
}

export async function markActionDoneAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try {
    await markActionDone(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions", "layout");
  return { status: "success", message: "Action marquée comme traitée hors ALTAIR." };
}

export async function discardAiActionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try {
    await discardAiAction(s.ctx, str(f, "id"), { reason: str(f, "reason") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions", "layout");
  return { status: "success", message: "Action écartée." };
}

export async function preparePriceChangeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  let id: string;
  try {
    id = (await preparePriceChange(s.ctx, { matchKey: str(f, "key") }, todayParis())).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions");
  redirect(`/intelligence/actions/${id}`);
}

export async function applyPriceChangeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try {
    await applyPriceChange(s.ctx, str(f, "id"), { priceTtc: str(f, "price") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/actions", "layout");
  revalidatePath("/menus", "layout");
  return {
    status: "success",
    message: "Prix appliqué à la fiche technique. Pensez à le changer aussi dans la caisse.",
  };
}

/* ───────── Recommandations ignorées (v0.117) ───────── */

export async function dismissRecoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  let until: string;
  try {
    until = (
      await dismissRecommendation(
        s.ctx,
        { recoId: str(f, "reco"), title: str(f, "title"), reason: str(f, "reason"), days: str(f, "days") },
        todayParis(),
      )
    ).until;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/recommandations");
  return { status: "success", message: `Recommandation ignorée jusqu'au ${until.split("-").reverse().join("/")}.` };
}

export async function restoreRecoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("ai.use");
  try {
    await restoreRecommendation(s.ctx, str(f, "reco"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/intelligence/recommandations");
  return { status: "success", message: "Recommandation rétablie." };
}
