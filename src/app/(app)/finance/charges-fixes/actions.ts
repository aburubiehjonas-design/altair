"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { quietAction } from "@/lib/actions/quiet";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError, fixedChargeKind, FIXED_FREQUENCIES } from "@/lib/finance";
import { createExpense, deleteExpense } from "@/lib/services/finance/expenses";
import { PeriodClosedError } from "@/lib/services/finance/period-guard";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** Ajout d'une charge fixe en quatre champs : quoi, combien, à quelle fréquence, depuis quand (v0.568). */
export async function createFixedChargeAction(_prev: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
  const s = await requirePage("expenses.create");
  const kind = fixedChargeKind(String(form.get("kind") ?? ""));
  if (!kind) return { status: "error", message: "Choisissez le type de charge." };
  const freq = String(form.get("frequency") ?? "monthly");
  const recurrence = FIXED_FREQUENCIES.find((f) => f.code === freq)?.code ?? "monthly";
  const precision = String(form.get("precision") ?? "")
    .trim()
    .slice(0, 100);
  try {
    await createExpense(s.ctx, {
      establishmentId: String(form.get("establishmentId") ?? ""),
      category: kind.category,
      label: precision ? `${kind.label} · ${precision}` : kind.label,
      periodStart: String(form.get("from") ?? ""),
      amountHt: String(form.get("amountHt") ?? ""),
      vatRate: kind.vatRate,
      dataStatus: "real_unvalidated",
      recurrence,
    });
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    if (e instanceof FinancialInputError || e instanceof PermissionDeniedError || e instanceof PeriodClosedError)
      return { status: "error", message: e.message };
    console.error("[charges-fixes] création", e);
    return {
      status: "error",
      message: "Erreur technique : la charge n'a pas été enregistrée. Réessayez dans un instant.",
    };
  }
  revalidatePath("/", "layout");
  return { status: "success", message: `${kind.label} ajouté(e) aux charges fixes.` };
}

/** Retrait d'une charge fixe saisie : suppression logique tracée (motif conservé dans l'audit). */
export async function deleteFixedChargeAction(form: FormData): Promise<void> {
  form = asForm(form);
  return quietAction("deleteFixedChargeAction", async () => {
    const s = await requirePage("expenses.delete");
    await deleteExpense(s.ctx, { id: String(form.get("id") ?? ""), reason: "Retirée des charges fixes" });
    revalidatePath("/", "layout");
  });
}
