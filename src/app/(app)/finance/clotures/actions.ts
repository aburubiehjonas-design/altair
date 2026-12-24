"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PeriodCloseError, closePeriod, reopenPeriod } from "@/lib/services/finance/period-close";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

/** Clôture un mois terminé (FIN-004) : droits, instantané et journal côté service. */
export async function closePeriodAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    const r = await closePeriod(s.ctx, {
      establishmentId: String(f.get("establishmentId") ?? ""),
      month: String(f.get("month") ?? ""),
      note: String(f.get("note") ?? ""),
      today: parisToday(),
    });
    revalidatePath("/", "layout");
    return {
      status: "success",
      message: r.changeSincePrevious
        ? "Mois clôturé. L'écart avec la clôture précédente est inscrit au journal."
        : "Mois clôturé : ses chiffres sont figés.",
    };
  } catch (e) {
    if (e instanceof PeriodCloseError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[clotures]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

/** Rouvre un mois clos, avec un motif obligatoire. */
export async function reopenPeriodAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("budget.manage");
  try {
    await reopenPeriod(s.ctx, {
      establishmentId: String(f.get("establishmentId") ?? ""),
      month: String(f.get("month") ?? ""),
      reason: String(f.get("reason") ?? ""),
    });
    revalidatePath("/", "layout");
    return {
      status: "success",
      message: "Mois rouvert : les écritures sont de nouveau possibles. Pensez à le clôturer à nouveau.",
    };
  } catch (e) {
    if (e instanceof PeriodCloseError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[clotures]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
