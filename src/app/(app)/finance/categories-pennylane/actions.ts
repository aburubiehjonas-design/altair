"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PennylaneCategoryError, setPennylaneCategorySpread, setPennylaneCategoryTarget } from "@/lib/services/pennylane-categories";
import type { FormState } from "@/components/ui/action-form";

/** Poste ALTAIR d'une catégorie Pennylane, choisi à la main (droit « budget.manage », audit côté service). */
export async function setCategoryTargetAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("budget.manage");
  try {
    await setPennylaneCategoryTarget(s.ctx, { label: String(f.get("label") ?? ""), target: String(f.get("target") ?? "") });
    revalidatePath("/", "layout");
    return { status: "success", message: "Enregistré : les résultats sont recalculés." };
  } catch (e) {
    if (e instanceof PennylaneCategoryError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

/** Étalement des factures d'une catégorie (1, 3, 6 ou 12 mois), droit « budget.manage », audit côté service. */
export async function setCategorySpreadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("budget.manage");
  try {
    await setPennylaneCategorySpread(s.ctx, { label: String(f.get("label") ?? ""), months: Number(f.get("months") ?? 1) });
    revalidatePath("/", "layout");
    return { status: "success", message: "Enregistré : les résultats sont recalculés." };
  } catch (e) {
    if (e instanceof PennylaneCategoryError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}
