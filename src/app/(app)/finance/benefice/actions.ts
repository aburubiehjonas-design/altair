"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { ProfitError, resetCorporateTaxSettings, saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import type { FormState } from "@/components/ui/action-form";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ProfitError || e instanceof PermissionDeniedError || e instanceof FinancialInputError)
    return { status: "error", message: e.message };
  console.error("[benefice]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Paramètres de l'impôt sur les sociétés estimé d'une société (droit « budget.manage », audit côté service). */
export async function saveTaxSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    const input = {
      companyId: str(f, "companyId"),
      reducedRateEligible: str(f, "reducedRateEligible") === "on",
      reducedRatePct: str(f, "reducedRatePct"),
      reducedThreshold: str(f, "reducedThreshold"),
      normalRatePct: str(f, "normalRatePct"),
      sourceNote: str(f, "sourceNote"),
    };
    await saveCorporateTaxSettings(s.ctx, input, undefined, champsInchanges(f));
    revalidatePath("/finance/benefice");
    return { status: "success", message: "Paramètres de l'impôt enregistrés." };
  } catch (e) {
    return fail(e);
  }
}

export async function resetTaxSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await resetCorporateTaxSettings(s.ctx, str(f, "companyId"));
    revalidatePath("/finance/benefice");
    return { status: "success", message: "Valeurs par défaut rétablies." };
  } catch (e) {
    return fail(e);
  }
}
