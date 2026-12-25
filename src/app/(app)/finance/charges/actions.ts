"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import {
  DoubleCountDecisionError,
  StopExpenseError,
  createExpense,
  deleteExpense,
  doubleCountWarning,
  setDoubleCountDecision,
  stopExpense,
} from "@/lib/services/finance/expenses";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { PeriodClosedError } from "@/lib/services/finance/period-guard";
import type { FormState } from "@/components/ui/action-form";
import { logged } from "@/lib/fallback";
import { asForm } from "@/lib/web/action-args";

export type ExpenseFormState = {
  status: "idle" | "success" | "error";
  message: string | null;
  fieldErrors: Record<string, string>;
  values: Record<string, string>;
  warning?: string | null;
};

export async function createExpenseAction(_prev: ExpenseFormState, form: FormData): Promise<ExpenseFormState> {
  form = asForm(form);
  const s = await requirePage("expenses.create");
  const values = Object.fromEntries(
    [
      "establishmentId",
      "category",
      "label",
      "supplier",
      "periodStart",
      "periodEnd",
      "amountHt",
      "vatRate",
      "dataStatus",
      "recurrence",
      "recurrenceUntil",
    ].map((k) => [k, String(form.get(k) ?? "")]),
  );
  try {
    const row = await createExpense(s.ctx, values as never);
    // C19-066 : la charge est déjà enregistrée. Un avertissement illisible (rôle qui saisit sans voir les charges, base
    // occupée) ne doit pas annoncer un échec : la personne la saisirait une deuxième fois.
    const warning = await doubleCountWarning(s.ctx, row).catch(logged("charges/doublon", null));
    revalidatePath("/", "layout");
    return {
      status: "success",
      message: `Charge « ${values.label} » enregistrée.`,
      warning: warning?.message ?? null,
      fieldErrors: {},
      values: {
        establishmentId: values.establishmentId ?? "",
        periodStart: values.periodStart ?? "",
        periodEnd: values.periodEnd ?? "",
      },
    };
  } catch (e) {
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of e.issues) fieldErrors[String(i.path[0] ?? "form")] ??= i.message;
      return { status: "error", message: "Corrigez les cases signalées, puis enregistrez.", fieldErrors, values };
    }
    if (e instanceof FinancialInputError)
      return { status: "error", message: e.message, fieldErrors: { vatRate: e.message }, values };
    if (e instanceof PermissionDeniedError || e instanceof PeriodClosedError)
      return { status: "error", message: e.message, fieldErrors: {}, values };
    console.error("[charges] création", e);
    return {
      status: "error",
      message: "Erreur technique : la charge n'a pas été enregistrée. Réessayez dans un instant.",
      fieldErrors: {},
      values,
    };
  }
}

export async function deleteExpenseAction(form: FormData): Promise<void> {
  form = asForm(form);
  return quietAction("deleteExpenseAction", async () => {
    const s = await requirePage("expenses.delete");
    await deleteExpense(s.ctx, { id: String(form.get("id") ?? ""), reason: String(form.get("reason") ?? "") });
    revalidatePath("/", "layout");
  });
}

/** Arrêt d'une charge récurrente à une date (loyer résilié, contrat changé) : le passé reste compté. */
export async function stopExpenseAction(_prev: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
  const s = await requirePage("expenses.delete");
  const lastDay = String(form.get("lastDay") ?? "");
  try {
    await stopExpense(s.ctx, { id: String(form.get("id") ?? ""), lastDay });
  } catch (e) {
    if (e instanceof StopExpenseError || e instanceof PermissionDeniedError || e instanceof PeriodClosedError)
      return { status: "error", message: e.message };
    console.error("[charges] arrêt", e);
    return { status: "error", message: "Erreur technique : la charge n'a pas été arrêtée. Réessayez dans un instant." };
  }
  revalidatePath("/", "layout");
  return {
    status: "success",
    message: `Charge comptée jusqu'au ${lastDay.split("-").reverse().join("/")}, puis arrêtée.`,
  };
}

/** Décision sur une charge suspecte de double comptage (FIN-RESULT-002) : garder, exclure, ou revenir au traitement par défaut. */
export async function doubleCountDecisionAction(form: FormData): Promise<void> {
  form = asForm(form);
  return quietAction("doubleCountDecisionAction", async () => {
    const s = await requirePage("expenses.create");
    const raw = String(form.get("decision") ?? "");
    const decision = raw === "keep" || raw === "exclude" ? raw : null;
    try {
      await setDoubleCountDecision(s.ctx, {
        id: String(form.get("id") ?? ""),
        decision,
        reason: String(form.get("reason") ?? ""),
      });
    } catch (e) {
      if (!(e instanceof DoubleCountDecisionError) && !(e instanceof PermissionDeniedError))
        console.error("[charges] décision double comptage", e);
      throw e;
    }
    revalidatePath("/", "layout");
  });
}
