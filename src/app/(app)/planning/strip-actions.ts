"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { saveDayBudgets, savePlanningObjectives } from "@/lib/services/planning-strip";

type Result = { ok: true } | { ok: false; message: string };
const fail = (e: unknown, tag: string): Result => {
  if (e instanceof ZodError) return { ok: false, message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error(tag, e);
  return { ok: false, message: "Erreur technique : rien n'a été enregistré." };
};

/** Panneau du planning (v0.357) : ventes budgétées de la semaine saisies directement dans la case du jour. */
export async function saveDayBudgetValuesAction(establishmentId: string, week: string, values: Record<string, string>): Promise<Result> {
  const s = await requirePage("team.manage");
  try {
    await saveDayBudgets(s.ctx, establishmentId, week, values);
    revalidatePath("/planning");
    return { ok: true };
  } catch (e) { return fail(e, "[planning-budgets]"); }
}

/** Panneau du planning (v0.357) : objectifs masse salariale max, productivité minimale, heures max de la semaine. */
export async function savePlanningObjectivesAction(establishmentId: string, week: string, input: { maxCostPct?: string; minProductivityHt?: string; maxWeeklyHours?: string; maxWeeklyCost?: string; weekSalesHt?: string }): Promise<Result> {
  const s = await requirePage("team.manage");
  try {
    await savePlanningObjectives(s.ctx, establishmentId, week, input);
    revalidatePath("/planning");
    return { ok: true };
  } catch (e) { return fail(e, "[planning-objectives]"); }
}
