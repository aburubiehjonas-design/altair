"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { setMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { monthTitle } from "@/lib/marketing/monthly-report";
import { deMois } from "@/lib/home/dates";
import { asForm } from "@/lib/web/action-args";

/** Recevoir (ou ne plus recevoir) le rapport marketing du mois par e-mail. */
export async function setMonthlyReportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const on = f.get("on") === "1";
  let r: Awaited<ReturnType<typeof setMonthlyReport>>;
  try {
    r = await setMonthlyReport(s.ctx, String(f.get("establishmentId") ?? ""), on);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[rapport marketing]", e);
    return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
  }
  revalidatePath("/marketing-aujourdhui/rapport");
  if (!on) return { status: "success", message: "Vous ne recevrez plus ce résumé par e-mail." };
  if (!r.mailReady)
    return {
      status: "success",
      message: "C'est noté, mais aucune adresse d'envoi n'est réglée : rien ne partira avant (Réglages › Connexions).",
    };
  return {
    status: "success",
    message: r.sendsNow
      ? `C'est noté : le résumé ${deMois(monthTitle(r.sendsNow))} part ${r.wait ? `${r.wait} à partir de 8 h` : "dans quelques minutes"}, puis un nouveau le 1er de chaque mois.`
      : "C'est noté : vous recevrez ce résumé par e-mail le 1er de chaque mois, à partir de 8 h.",
  };
}
