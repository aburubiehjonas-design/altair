"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FlashError, FlashRuleError, addFlashPhoto, markFlashShared, removeFlashPhoto, reopenFlash, saveFlashDraft, saveFlashSettings, validateFlash } from "@/lib/services/flash";
import { FinancialInputError } from "@/lib/finance";
import { isFlashKind, type FlashKind } from "@/lib/flash/rules";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
type Ctx = Awaited<ReturnType<typeof requirePage>>["ctx"];

async function run(fn: (ctx: Ctx) => Promise<string>, perm: "flash.record" = "flash.record"): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try { message = await fn(s.ctx); } catch (e) {
    if (e instanceof FlashError || e instanceof FlashRuleError || e instanceof PermissionDeniedError || e instanceof FinancialInputError) return { status: "error", message: e.message };
    console.error("[flash]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/flash", "layout");
  return { status: "success", message };
}

function target(f: FormData): { establishmentId: string; day: string; kind: FlashKind } {
  const kind = str(f, "kind");
  if (!isFlashKind(kind)) throw new FlashError("Flash inconnu.");
  return { establishmentId: str(f, "establishmentId"), day: str(f, "day"), kind };
}

/** Brouillon enregistré automatiquement : champs « m.<clé> » du formulaire. */
export async function saveDraftAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const manual: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (k.startsWith("m.") && typeof v === "string") manual[k.slice(2)] = v;
    const r = await saveFlashDraft(ctx, { ...target(f), manual });
    return r.changed ? "Brouillon enregistré." : "Aucune modification.";
  });
}

export async function addPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const file = f.get("photo");
    if (!(file instanceof File) || !file.size) throw new FlashError("Choisissez ou prenez une photo.");
    await addFlashPhoto(ctx, { ...target(f), slot: str(f, "slot") }, new Uint8Array(await file.arrayBuffer()));
    return "Photo ajoutée.";
  });
}

export async function removePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => { await removeFlashPhoto(ctx, str(f, "photoId")); return "Photo retirée."; });
}

export async function validateAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => { await validateFlash(ctx, target(f)); return "Flash validé : le message est prêt à partager."; });
}

export async function sharedAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const ch = str(f, "channel") === "copie" ? "copie" : "whatsapp";
    const r = await markFlashShared(ctx, str(f, "id"), ch);
    return r.already ? "Déjà indiqué comme envoyé." : "Indiqué comme envoyé.";
  });
}

export async function reopenAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => { await reopenFlash(ctx, str(f, "id"), str(f, "reason")); return "Flash rouvert : nouvelle version en brouillon."; });
}

export async function settingsAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(async (ctx) => {
    const b = (k: string) => f.get(k) === "on";
    const n = Number(str(f, "groupMinCovers"));
    await saveFlashSettings(ctx, str(f, "establishmentId"), {
      times: { lets_start: str(f, "t.lets_start"), avant_midi: str(f, "t.avant_midi"), flash_16h: str(f, "t.flash_16h"), fermeture: str(f, "t.fermeture") },
      morningFrom: str(f, "morningFrom"), morningTo: str(f, "morningTo"), lunchFrom: str(f, "lunchFrom"), lunchTo: str(f, "lunchTo"), lunchService: str(f, "lunchService"),
      groupMinCovers: Number.isInteger(n) ? n : undefined, groupKeyword: str(f, "groupKeyword"), goCityKeyword: str(f, "goCityKeyword"),
      goCityEnabled: b("goCityEnabled"), cashSheetPhoto: b("cashSheetPhoto"), show16hTarget: b("show16hTarget"), show16hN1: b("show16hN1"),
    });
    return "Réglages enregistrés.";
  });
}
