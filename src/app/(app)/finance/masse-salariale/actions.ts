"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { PayrollParametersError, deletePayrollParameterVersion, savePayrollParameters } from "@/lib/services/payroll-cost";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PayrollParametersError || e instanceof PermissionDeniedError || e instanceof FinancialInputError) return { status: "error", message: e.message };
  console.error("[masse-salariale]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Enregistre une version des paramètres de masse salariale (droit « budget.manage », audit côté service). */
export async function savePayrollParametersAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("budget.manage");
  try {
    await savePayrollParameters(s.ctx, { establishmentId: str(f, "establishmentId"), effectiveFrom: str(f, "effectiveFrom"), employerChargePct: str(f, "employerChargePct"), laborAlertPct: str(f, "laborAlertPct"), sourceNote: str(f, "sourceNote"), minProductivityHt: str(f, "minProductivityHt") });
    revalidatePath("/", "layout");
    return { status: "success", message: "Paramètres enregistrés." };
  } catch (e) { return fail(e); }
}

/** Supprime une version (motif obligatoire, audit côté service). */
export async function deletePayrollParametersAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("budget.manage");
  try {
    await deletePayrollParameterVersion(s.ctx, { id: str(f, "id"), reason: str(f, "reason") });
    revalidatePath("/", "layout");
    return { status: "success", message: "Version supprimée." };
  } catch (e) { return fail(e); }
}
