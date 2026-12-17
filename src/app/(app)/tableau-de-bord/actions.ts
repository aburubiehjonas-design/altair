"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  LayoutError,
  applyDashboardPreset,
  resetDashboardLayout,
  saveDashboardLayout,
} from "@/lib/services/steering/dashboard-layout";
import { DASHBOARD_BLOCKS } from "@/lib/dashboard/layouts";
import type { FormState } from "@/components/ui/action-form";

async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("dashboard.view");
  try {
    const message = await fn(s.ctx);
    revalidatePath("/");
    revalidatePath("/tableau-de-bord");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof LayoutError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[tableau de bord]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

export async function applyPresetAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await applyDashboardPreset(ctx, String(f.get("preset") ?? ""));
    return "Centre de commande mis à jour.";
  });
}
export async function saveLayoutAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    const blocks = DASHBOARD_BLOCKS.filter((b) => f.has(`rank:${b.key}`)).map((b) => ({
      key: b.key,
      visible: f.get(`show:${b.key}`) === "on",
      rank: Number(f.get(`rank:${b.key}`) || 99),
    }));
    await saveDashboardLayout(ctx, blocks);
    return "Disposition enregistrée.";
  });
}
export async function resetLayoutAction(_p: FormState, _f: FormData) {
  return run(async (ctx) => {
    await resetDashboardLayout(ctx);
    return "Affichage par défaut rétabli.";
  });
}
