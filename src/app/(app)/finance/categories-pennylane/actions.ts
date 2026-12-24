"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PennylaneCategoryError,
  setPennylaneCategorySpread,
  setPennylaneCategoryTarget,
} from "@/lib/services/finance/pennylane-categories";
import {
  PennylaneMatchError,
  decidePennylaneMatch,
  undoPennylaneMatch,
} from "@/lib/services/finance/pennylane-matches";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** Poste ALTAIR d'une catégorie Pennylane, choisi à la main (droit « budget.manage », audit côté service). */
export async function setCategoryTargetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await setPennylaneCategoryTarget(s.ctx, {
      label: String(f.get("label") ?? ""),
      target: String(f.get("target") ?? ""),
    });
    revalidatePath("/", "layout");
    return { status: "success", message: "Enregistré : les résultats sont recalculés." };
  } catch (e) {
    if (e instanceof PennylaneCategoryError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

/** Étalement des factures d'une catégorie (1, 3, 6 ou 12 mois), droit « budget.manage », audit côté service. */
export async function setCategorySpreadAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await setPennylaneCategorySpread(s.ctx, {
      label: String(f.get("label") ?? ""),
      months: Number(f.get("months") ?? 1),
    });
    revalidatePath("/", "layout");
    return { status: "success", message: "Enregistré : les résultats sont recalculés." };
  } catch (e) {
    if (e instanceof PennylaneCategoryError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

/** Quasi-jumelle tranchée : même pièce qu'une facture d'achat ALTAIR, ou pièce distincte (NEW-002). Audit côté service. */
export async function decideMatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await decidePennylaneMatch(s.ctx, {
      recordId: String(f.get("recordId") ?? ""),
      purchaseInvoiceId: String(f.get("purchaseInvoiceId") ?? ""),
      decision: String(f.get("decision") ?? ""),
      coveredInvoiceIds: String(f.get("coveredInvoiceIds") ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    });
    revalidatePath("/", "layout");
    return { status: "success", message: "Enregistré : les résultats sont recalculés." };
  } catch (e) {
    if (e instanceof PennylaneMatchError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

/** Annule une décision sur une quasi-jumelle (NEW-002). */
export async function undoMatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await undoPennylaneMatch(s.ctx, String(f.get("recordId") ?? ""));
    revalidatePath("/", "layout");
    return { status: "success", message: "Décision annulée." };
  } catch (e) {
    if (e instanceof PennylaneMatchError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[categories-pennylane]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
