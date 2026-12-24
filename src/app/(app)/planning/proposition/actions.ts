"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { AutoPlanningError, applyAutoPlanning } from "@/lib/services/team/auto-planning";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function applyAutoPlanningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const keys = f.getAll("key").map(String);
  if (!keys.length && str(f, "all") !== "1") return { status: "error", message: "Cochez au moins un shift à ajouter." };
  try {
    const r = await applyAutoPlanning(
      s.ctx,
      str(f, "establishmentId"),
      str(f, "monday"),
      str(f, "all") === "1" ? "all" : keys,
    );
    revalidatePath("/planning");
    revalidatePath("/planning/proposition");
    return {
      status: "success",
      message: `${pluriel(r.created, "shift ajouté")} au planning en brouillon${r.unassigned ? `, dont ${r.unassigned} à pourvoir` : ""}. Relisez puis publiez depuis le planning.`,
      link: null,
    };
  } catch (e) {
    if (e instanceof AutoPlanningError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[planning auto]", e);
    return { status: "error", message: "Erreur technique : rien n'a été ajouté. Réessayez dans un instant." };
  }
}
