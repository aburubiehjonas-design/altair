"use server";
import { deNom } from "@/lib/format/lieu";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { applyBudgetFromHistory, BudgetError, saveBudget } from "@/lib/services/finance/budget";
import { isBudgetBasis } from "@/lib/finance";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { todayParis } from "@/lib/web/scope";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

export async function saveBudgetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  const month = str(f, "month");
  const autre = await changedByOther(
    s.ctx,
    {
      entityType: "establishment",
      entityId: str(f, "establishmentId"),
      action: "budget.save",
      part: { key: "months", value: month },
      label: "cet objectif",
    },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    const r = await saveBudget(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        month,
        revenueHt: str(f, "revenueHt"),
        covers: str(f, "covers"),
        chargesHt: str(f, "chargesHt"),
        foodCostPct: str(f, "foodCostPct"),
        beverageCostPct: str(f, "beverageCostPct"),
        laborCostPct: str(f, "laborCostPct"),
      },
      { untilDecember: str(f, "untilDecember") === "1" },
    );
    revalidatePath("/", "layout");
    const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
    if (r.deleted)
      return {
        status: "success",
        message: r.months > 1 ? `Objectifs retirés ${deNom(name)} à décembre.` : `Objectif ${deNom(name)} retiré.`,
      };
    return {
      status: "success",
      message:
        r.months > 1
          ? `Objectif enregistré ${deNom(name)} à décembre (${r.months} mois).`
          : `Objectif ${deNom(name)} enregistré.`,
    };
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof BudgetError || e instanceof PermissionDeniedError || e instanceof FinancialInputError)
      return { status: "error", message: e.message };
    console.error("[budget]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function applyHistoryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  const basis = str(f, "basis");
  if (!isBudgetBasis(basis)) return { status: "error", message: "Choisissez une base de calcul dans la liste." };
  try {
    const r = await applyBudgetFromHistory(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      month: str(f, "month"),
      basis,
      growthPct: str(f, "growthPct"),
      today: todayParis(),
      untilDecember: str(f, "untilDecember") === "1",
    });
    revalidatePath("/", "layout");
    if (!r.written)
      return { status: "error", message: "Aucune donnée sur la période de base : rien n'a été enregistré." };
    return {
      status: "success",
      message: `Objectifs calculés enregistrés pour ${r.written} mois${r.skipped ? ` (${r.skipped} mois sans historique ou trop récent, sans changement)` : ""}.`,
    };
  } catch (e) {
    if (e instanceof BudgetError || e instanceof PermissionDeniedError || e instanceof FinancialInputError)
      return { status: "error", message: e.message };
    console.error("[budget.history]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
