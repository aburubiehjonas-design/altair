"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createForecastEvent, deleteForecastEvent, ForecastEventError } from "@/lib/services/finance/forecast-calendar";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function toError(e: unknown, tag: string): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ForecastEventError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error(`[${tag}]`, e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function addForecastEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    const r = await createForecastEvent(s.ctx, {
      label: str(f, "label"),
      establishmentId: str(f, "establishmentId"),
      fromDay: str(f, "fromDay"),
      toDay: str(f, "toDay"),
      impactPct: str(f, "impactPct"),
      note: str(f, "note"),
    });
    revalidatePath("/finance/previsions");
    revalidatePath("/planning/proposition");
    return { status: "success", message: `« ${r.label} » ajouté aux prévisions.` };
  } catch (e) {
    return toError(e, "prévisions");
  }
}

export async function deleteForecastEventAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await deleteForecastEvent(s.ctx, str(f, "id"));
    revalidatePath("/finance/previsions");
    revalidatePath("/planning/proposition");
    return { status: "success", message: "Événement retiré." };
  } catch (e) {
    return toError(e, "prévisions");
  }
}
