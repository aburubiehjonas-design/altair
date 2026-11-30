"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { saveDayBudgets } from "@/lib/services/planning-strip";
import type { FormState } from "@/components/ui/action-form";

/** Ventes budgétées des jours de la semaine (droit « team.manage », audit côté service). */
export async function saveDayBudgetsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  try {
    const values: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (k.startsWith("d_")) values[k.slice(2)] = String(v);
    await saveDayBudgets(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("week") ?? ""), values);
    revalidatePath("/planning");
    return { status: "success", message: "Ventes budgétées enregistrées." };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[planning-budgets]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}
