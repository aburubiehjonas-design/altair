"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { BudgetError, saveBudget } from "@/lib/services/budget";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export async function saveBudgetAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("budget.manage");
  const month = str(f, "month");
  try {
    const r = await saveBudget(s.ctx, { establishmentId: str(f, "establishmentId"), month, revenueHt: str(f, "revenueHt"), covers: str(f, "covers"), chargesHt: str(f, "chargesHt"),
      foodCostPct: str(f, "foodCostPct"), beverageCostPct: str(f, "beverageCostPct"), laborCostPct: str(f, "laborCostPct") }, { untilDecember: str(f, "untilDecember") === "1" });
    revalidatePath("/", "layout");
    const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
    if (r.deleted) return { status: "success", message: r.months > 1 ? `Objectifs retirés de ${name} à décembre.` : `Objectif de ${name} retiré.` };
    return { status: "success", message: r.months > 1 ? `Objectif enregistré de ${name} à décembre (${r.months} mois).` : `Objectif de ${name} enregistré.` };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof BudgetError || e instanceof PermissionDeniedError || e instanceof FinancialInputError) return { status: "error", message: e.message };
    console.error("[budget]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}
