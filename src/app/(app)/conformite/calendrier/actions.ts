"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { CalendarError, saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveCalendarSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  try {
    await saveCalendarSettings(s.ctx, {
      companyId: str(f, "companyId"),
      fiscalYearEndMonth: str(f, "fiscalYearEndMonth"),
      corporateTax: str(f, "corporateTax") as "",
      dsnDay: str(f, "dsnDay") as "",
    });
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof CalendarError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[calendrier]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/conformite", "layout");
  return { status: "success", message: "Réglages enregistrés : le calendrier est recalculé." };
}
