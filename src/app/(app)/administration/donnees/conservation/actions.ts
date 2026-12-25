"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { RetentionError, holdRecord, releaseHold } from "@/lib/services/compliance/retention";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const PATH = "/administration/donnees/conservation";
function fail(e: unknown): FormState {
  if (e instanceof RetentionError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[conservation]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function holdRecordAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("privacy.manage", { arret: true });
  try {
    await holdRecord(s.ctx, {
      ruleKey: String(f.get("ruleKey") ?? ""),
      entityId: String(f.get("entityId") ?? ""),
      reason: String(f.get("reason") ?? ""),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Fiche gardée : elle ne sera pas effacée tant que vous ne la libérez pas." };
}

export async function releaseHoldAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("privacy.manage", { arret: true });
  try {
    await releaseHold(s.ctx, String(f.get("holdId") ?? ""));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "La fiche suivra de nouveau sa durée de conservation." };
}
