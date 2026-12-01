"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { cancelKitchenLabel, printKitchenLabel, saveShelfLife } from "@/lib/services/kitchen-labels";
import type { FormState } from "@/components/ui/action-form";

function toError(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[etiquettes]", e);
  return { status: "error", message: "Erreur technique : aucune étiquette n'a été enregistrée." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Enregistre l'étiquette (lot attribué) et renvoie le lien du PDF à imprimer. */
export async function printLabelAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  try {
    const r = await printKitchenLabel(s.ctx, {
      establishmentId: str(f, "establishmentId"), kind: str(f, "kind") as "production", recipeId: str(f, "recipeId"), itemId: str(f, "itemId"),
      productLabel: str(f, "productLabel"), day: str(f, "day"), days: str(f, "days"), originalDlc: str(f, "originalDlc"), supplierLot: str(f, "supplierLot"),
      quantity: str(f, "quantity"), service: str(f, "service"), format: str(f, "format"), copies: str(f, "copies"), remember: f.get("remember") === "on",
    });
    revalidatePath("/haccp", "layout");
    return {
      status: "success", message: `Lot ${r.lotNumber} · DLC ${frDay(r.dlc)}${r.capped ? " (DLC d'origine du fabricant, plus courte)" : ""} · ${r.copies} étiquette${r.copies > 1 ? "s" : ""}`,
      link: `/haccp/etiquettes/pdf?ids=${r.id}`, linkLabel: r.id,
    };
  } catch (e) { return toError(e); }
}

export async function cancelLabelAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try { await cancelKitchenLabel(s.ctx, str(f, "id"), str(f, "reason")); } catch (e) { return toError(e); }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Étiquette annulée (elle reste visible avec le motif)." };
}

export async function saveShelfLifeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try {
    await saveShelfLife(s.ctx, { target: str(f, "target") as "recipe", id: str(f, "id"), days: str(f, "days"), storageNote: str(f, "storageNote") });
  } catch (e) { return toError(e); }
  revalidatePath("/haccp/etiquettes", "layout");
  return { status: "success", message: "Enregistré." };
}
