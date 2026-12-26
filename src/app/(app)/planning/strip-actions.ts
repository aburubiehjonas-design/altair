"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { saveDayBudgets, savePlanningObjectives } from "@/lib/services/team/planning-strip";
import type { FormState } from "@/components/ui/action-form";
import { CASES_OBJECTIFS } from "@/lib/finance/planning-objectives";
import { champsInchanges, champsVides } from "@/lib/web/saisie-fusion";
import { asForm, asText } from "@/lib/web/action-args";

type Result = { ok: true } | { ok: false; message: string };
const fail = (e: unknown, tag: string): Result => {
  if (e instanceof ZodError)
    return { ok: false, message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error(tag, e);
  return { ok: false, message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
};

/** Panneau du planning (v0.357) : ventes budgétées de la semaine saisies directement dans la case du jour. */
export async function saveDayBudgetValuesAction(
  establishmentId: string,
  week: string,
  values: Record<string, string>,
): Promise<Result> {
  week = asText(week);
  establishmentId = asText(establishmentId);
  const s = await requirePage("team.manage");
  try {
    await saveDayBudgets(s.ctx, establishmentId, week, values);
    revalidatePath("/planning");
    return { ok: true };
  } catch (e) {
    return fail(e, "[planning-budgets]");
  }
}

/** Panneau du planning (v0.357) : objectifs masse salariale max, productivité minimale, heures max de la semaine. */
export async function savePlanningObjectivesAction(
  establishmentId: string,
  week: string,
  input: {
    maxCostPct?: string;
    minProductivityHt?: string;
    maxWeeklyHours?: string;
    maxWeeklyCost?: string;
    weekSalesHt?: string;
    maxMonthlyHours?: string;
    maxMonthlyCost?: string;
    objectivePeriod?: "semaine" | "mois";
  },
): Promise<Result> {
  week = asText(week);
  establishmentId = asText(establishmentId);
  const s = await requirePage("team.manage");
  try {
    await savePlanningObjectives(s.ctx, establishmentId, week, input);
    revalidatePath("/planning");
    return { ok: true };
  } catch (e) {
    return fail(e, "[planning-objectives]");
  }
}

/** RH › Objectifs (v0.375) : formulaire des objectifs du planning, en vigueur à partir de la semaine choisie. */
export async function saveObjectivesFormAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  // Case non touchée : non envoyée, l'objectif en vigueur reste, même changé entre-temps par une autre personne (C07-091).
  // Une autre semaine de départ est choisie exprès : toutes les cases affichées valent alors à partir d'elle.
  const lus = champsInchanges(f);
  const g = (k: string) =>
    lus.has("from") && lus.has(k) && k !== "from" && k !== "establishmentId" ? "" : String(f.get(k) ?? "");
  // Case vidée : l'objectif est retiré à partir de cette semaine, les semaines d'avant gardent le leur.
  const vides = champsVides(f);
  const retirer = CASES_OBJECTIFS.filter((k) => vides.has(k));
  try {
    const objectifs = {
      maxCostPct: g("maxCostPct"),
      minProductivityHt: g("minProductivityHt"),
      maxWeeklyHours: g("maxWeeklyHours"),
      maxWeeklyCost: g("maxWeeklyCost"),
      maxMonthlyHours: g("maxMonthlyHours"),
      maxMonthlyCost: g("maxMonthlyCost"),
      targetWeeklySalesHt: g("targetWeeklySalesHt"),
      targetMonthlySalesHt: g("targetMonthlySalesHt"),
      objectivePeriod: g("objectivePeriod") === "mois" ? "mois" : g("objectivePeriod") === "semaine" ? "semaine" : null,
    } as const;
    await savePlanningObjectives(s.ctx, g("establishmentId"), g("from"), objectifs, undefined, retirer);
    revalidatePath("/planning");
    revalidatePath("/rh/objectifs");
    return {
      status: "success",
      message: retirer.length ? "Objectifs enregistrés, les cases vidées sont retirées." : "Objectifs enregistrés.",
    };
  } catch (e) {
    const r = fail(e, "[rh-objectifs]");
    return { status: "error", message: r.ok ? "" : r.message };
  }
}
