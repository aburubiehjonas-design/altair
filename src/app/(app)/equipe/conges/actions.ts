"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  LeaveError,
  addLeaveAdjustment,
  adoptPayslipBalance,
  deleteLeaveAdjustment,
  saveLeaveSettings,
} from "@/lib/services/team/leave";
import { noteSickReturn } from "@/lib/services/team/sick-return";
import type { FormState } from "@/components/ui/action-form";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof LeaveError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  console.error("[congés]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveLeaveSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const input = {
      establishmentId: str(f, "establishmentId"),
      cpUnit: str(f, "cpUnit") as "ouvrables",
      overtimeAsRest: f.get("overtimeAsRest") === "on",
    };
    await saveLeaveSettings(s.ctx, input, undefined, { untouched: champsInchanges(f) });
    revalidatePath("/equipe/conges");
    return { status: "success", message: "Réglages enregistrés : les compteurs sont recalculés." };
  } catch (e) {
    return fail(e);
  }
}

/** Retour d'arrêt : le salarié a reçu ses jours de congés et leur date limite. */
export async function noteSickReturnAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  const told = str(f, "fait") === "oui";
  try {
    await noteSickReturn(s.ctx, id, told);
    revalidatePath(`/equipe/conges/${id}`);
    return { status: "success", message: told ? "Noté : la tâche disparaît de l'accueil." : "Note annulée." };
  } catch (e) {
    return fail(e);
  }
}

export async function addAdjustmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    await addLeaveAdjustment(s.ctx, {
      employeeId: id,
      counter: str(f, "counter"),
      effectiveDate: str(f, "effectiveDate"),
      amount: str(f, "amount"),
      reason: str(f, "reason"),
    });
    revalidatePath(`/equipe/conges/${id}`);
    return { status: "success", message: "Reprise enregistrée et compteur recalculé." };
  } catch (e) {
    return fail(e);
  }
}

export async function adoptPayslipBalanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    const { changed } = await adoptPayslipBalance(s.ctx, {
      employeeId: id,
      month: str(f, "month"),
      balancePrev: str(f, "balancePrev"),
      balanceCur: str(f, "balanceCur"),
    });
    revalidatePath(`/equipe/conges/${id}`);
    return {
      status: "success",
      message: changed
        ? "Soldes du bulletin repris : les compteurs repartent de là."
        : "Les compteurs affichaient déjà ces soldes : rien à corriger.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteAdjustmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await deleteLeaveAdjustment(s.ctx, str(f, "id"));
    revalidatePath(`/equipe/conges/${str(f, "employeeId")}`);
    return { status: "success", message: "Ligne supprimée." };
  } catch (e) {
    return fail(e);
  }
}
