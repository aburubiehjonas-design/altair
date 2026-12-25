"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError, formatEUR } from "@/lib/finance";
import { StaffMealError, cancelStaffMeal, mealPeople, recordStaffMeals } from "@/lib/services/haccp/staff-meals";
import type { FormState } from "@/components/ui/action-form";
import { asForm, asText } from "@/lib/web/action-args";

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof StaffMealError || e instanceof PermissionDeniedError || e instanceof FinancialInputError)
    return { status: "error", message: e.message };
  console.error("[repas-personnel]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function recordStaffMealAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      const r = await recordStaffMeals(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        mealDate: str(f, "mealDate"),
        service: str(f, "service"),
        employeeIds: f.getAll("employeeId").map(String),
        beneficiaryName: str(f, "beneficiaryName"),
        recipeId: str(f, "recipeId"),
        portions: str(f, "portions"),
        pricing: str(f, "pricing") as "offert",
        amountPaid: str(f, "amountPaid"),
        comment: str(f, "comment"),
      });
      revalidatePath("/menus/repas-personnel");
      const paid = r.paid.isZero() ? "offert" : `${formatEUR(r.paid)} payé${r.count > 1 ? "s par chacun" : ""}`;
      return {
        status: "success",
        message: `${r.count} repas enregistré${r.count > 1 ? "s" : ""} (${paid}${r.totalCost ? ` · coût matière ${formatEUR(r.totalCost)} par repas` : " · coût matière inconnu"}).`,
      };
    } catch (e) {
      return toError(e);
    }
  });
}

/** Équipe du jour choisi (C01-208) : la date changée, « au planning » restait celle d'aujourd'hui. Null : pas pu être lue. */
export async function mealPeopleAction(establishmentId: string, day: string) {
  day = asText(day);
  establishmentId = asText(establishmentId);
  const s = await requirePage("stock.manage");
  try {
    return await mealPeople(s.ctx, establishmentId, day);
  } catch (e) {
    toError(e);
    return null;
  }
}

export async function cancelStaffMealAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    await cancelStaffMeal(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/menus/repas-personnel");
  return { status: "success", message: "Repas annulé (il reste visible avec le motif)." };
}
