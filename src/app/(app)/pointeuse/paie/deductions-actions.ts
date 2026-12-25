"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PayrollDeductionError,
  createDeduction,
  decideAdvance,
  deleteDeduction,
  endDeduction,
} from "@/lib/services/team/payroll-deductions";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("team.sensitive");
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof PayrollDeductionError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[paie:acomptes]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/pointeuse/paie");
  revalidatePath("/rh/acomptes");
  return { status: "success", message };
}

/** Acompte accordé ou saisie sur salaire saisis par la direction (v0.268). */
export async function createDeductionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    const kind = str(f, "kind") === "saisie" ? "saisie" : "acompte";
    await createDeduction(ctx, {
      establishmentId: str(f, "establishmentId"),
      employeeId: str(f, "employeeId"),
      kind,
      monthFrom: str(f, "monthFrom"),
      monthTo: str(f, "monthTo"),
      amount: str(f, "amount"),
      creditor: str(f, "creditor"),
      note: str(f, "note"),
      paidOn: str(f, "paidOn"),
    });
    return kind === "saisie" ? "Saisie sur salaire enregistrée." : "Acompte enregistré.";
  });
}
export async function decideAdvanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    const ok = str(f, "accept") === "1";
    await decideAdvance(ctx, str(f, "id"), ok);
    return ok ? "Acompte accepté." : "Demande refusée.";
  });
}
/** Dernier mois retenu d'une saisie : les mois déjà retenus restent. */
export async function endDeductionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await endDeduction(ctx, str(f, "id"), str(f, "lastMonth"));
    return "Saisie arrêtée : les mois déjà retenus sont gardés.";
  });
}
export async function deleteDeductionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await deleteDeduction(ctx, str(f, "id"), undefined, { unpaidOnly: str(f, "unpaidOnly") === "1" });
    return "Ligne supprimée.";
  });
}
