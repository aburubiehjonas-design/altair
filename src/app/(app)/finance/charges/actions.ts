"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { createExpense, deleteExpense, doubleCountWarning } from "@/lib/services/expenses";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";

export type ExpenseFormState = { status: "idle" | "success" | "error"; message: string | null; fieldErrors: Record<string, string>; values: Record<string, string>; warning?: string | null };

export async function createExpenseAction(_prev: ExpenseFormState, form: FormData): Promise<ExpenseFormState> {
  const s = await requirePage("expenses.create");
  const values = Object.fromEntries(["establishmentId", "category", "label", "supplier", "periodStart", "periodEnd", "amountHt", "vatRate", "dataStatus", "recurrence", "recurrenceUntil"].map((k) => [k, String(form.get(k) ?? "")]));
  try {
    const row = await createExpense(s.ctx, values as never);
    const warning = await doubleCountWarning(s.ctx, row);
    revalidatePath("/", "layout");
    return { status: "success", message: `Charge « ${values.label} » enregistrée.`, warning: warning?.message ?? null, fieldErrors: {}, values: { establishmentId: values.establishmentId ?? "", periodStart: values.periodStart ?? "", periodEnd: values.periodEnd ?? "" } };
  } catch (e) {
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of e.issues) fieldErrors[String(i.path[0] ?? "form")] ??= i.message;
      return { status: "error", message: "Le formulaire contient des erreurs.", fieldErrors, values };
    }
    if (e instanceof FinancialInputError) return { status: "error", message: e.message, fieldErrors: { vatRate: e.message }, values };
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message, fieldErrors: {}, values };
    console.error("[charges] création", e);
    return { status: "error", message: "Erreur technique : la charge n'a pas été enregistrée.", fieldErrors: {}, values };
  }
}

export async function deleteExpenseAction(form: FormData): Promise<void> {
  const s = await requirePage("expenses.delete");
  await deleteExpense(s.ctx, { id: String(form.get("id") ?? ""), reason: String(form.get("reason") ?? "") });
  revalidatePath("/", "layout");
}
