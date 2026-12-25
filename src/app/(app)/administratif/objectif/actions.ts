"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { goalToPlanning, saveObjective } from "@/lib/services/administratif/administratif-objectifs";
import {
  mailObjectivePdf,
  saveObjectiveSendings,
  type ObjectivePdf,
} from "@/lib/services/administratif/administratif-objectifs-envois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { ofMonth } from "@/lib/administratif/objectives";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(
  permission: "budget.manage" | "team.manage" | "sales.view",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const s = await requirePage(permission);
  try {
    const message = await fn(s.ctx);
    revalidatePath("/administratif", "layout");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[administratif objectif]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function saveGoalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("budget.manage", async (ctx) => {
    const month = str(f, "month");
    const other = await changedByOther(
      ctx,
      {
        entityType: "establishment",
        entityId: str(f, "establishmentId"),
        action: "budget.sales_goal",
        part: { key: "month", value: month },
        label: "cet objectif",
      },
      f,
    );
    if (other) throw new DomainError(other);
    await saveObjective(
      ctx,
      str(f, "establishmentId"),
      { month, revenueTtc: str(f, "revenueTtc"), revenueHt: str(f, "revenueHt"), covers: str(f, "covers") },
      todayParis(),
    );
    return str(f, "revenueTtc").trim() ? `Objectif ${ofMonth(month)} enregistré.` : "Objectif retiré.";
  });
}
export async function removeGoalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("budget.manage", async (ctx) => {
    await saveObjective(
      ctx,
      str(f, "establishmentId"),
      { month: str(f, "month"), revenueTtc: "", covers: "" },
      todayParis(),
    );
    return "Objectif retiré.";
  });
}
export async function goalToPlanningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("team.manage", async (ctx) => {
    await goalToPlanning(ctx, str(f, "establishmentId"), str(f, "monday"), todayParis());
    revalidatePath("/planning");
    return "Ventes visées reprises dans le planning de cette semaine.";
  });
}
export async function saveSendingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("budget.manage", async (ctx) => {
    const other = await changedByOther(
      ctx,
      {
        entityType: "establishment",
        entityId: str(f, "establishmentId"),
        action: "objective_sending.settings",
        label: "les envois automatiques",
      },
      f,
    );
    if (other) throw new DomainError(other);
    const input = {
      week: f.has("week"),
      review: f.has("review"),
      plan: f.has("plan"),
      recipients: f.getAll("recipients").map(String),
    };
    await saveObjectiveSendings(ctx, str(f, "establishmentId"), input, todayParis());
    return input.week || input.review || input.plan
      ? "Envois automatiques enregistrés."
      : "Envois automatiques coupés.";
  });
}
export async function mailPdfAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("sales.view", (ctx) =>
    uneSeuleFois(f, ctx.userId, async () => {
      const kind = str(f, "kind") as ObjectivePdf;
      const at = str(f, "at");
      if (!["semaine", "bilan", "plan"].includes(kind) || !/^\d{4}-\d{2}(-\d{2})?$/.test(at))
        throw new DomainError("Document inconnu.");
      const to = await mailObjectivePdf(ctx, str(f, "establishmentId"), kind, at, todayParis());
      deliverAfterResponse(ctx.organizationId);
      return `PDF en route vers ${to}.`;
    }),
  );
}
