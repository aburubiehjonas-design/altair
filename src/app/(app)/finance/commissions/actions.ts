"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FeeRuleError, saveFeeRule, setFeeRuleArchived } from "@/lib/services/purchasing/fee-rules";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof FeeRuleError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[commissions]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function saveFeeRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("expenses.create");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "fee_rule", entityId: str(f, "id"), action: "fee_rule.update" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    await saveFeeRule(s.ctx, str(f, "id") || null, {
      establishmentId: str(f, "establishmentId"),
      kind: str(f, "kind") as "plateforme",
      label: str(f, "label"),
      ratePct: str(f, "ratePct") || "0",
      basis: (str(f, "basis") || "ttc") as "ttc",
      matchChannel: str(f, "matchChannel"),
      matchPayment: str(f, "matchPayment"),
      fixedMonthlyHt: str(f, "fixedMonthlyHt"),
      validFrom: str(f, "validFrom"),
      validTo: str(f, "validTo"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout");
  return {
    status: "success",
    message: "Règle enregistrée : le résultat, le bénéfice et le pré-bilan sont recalculés.",
  };
}

export async function archiveFeeRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("expenses.create");
  try {
    await setFeeRuleArchived(s.ctx, str(f, "id"), str(f, "archived") === "1");
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout");
  return {
    status: "success",
    message: str(f, "archived") === "1" ? "Règle archivée : elle ne compte plus." : "Règle rétablie.",
  };
}
