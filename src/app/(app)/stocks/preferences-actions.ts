"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { TheoreticalStockError, saveStockPreferences } from "@/lib/services/purchasing/theoretical-stock";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

/** Préférences de stock d'un établissement : base des états (K-118) et/ou préavis de péremption. */
export async function saveStockPreferencesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    const r = await saveStockPreferences(s.ctx, String(f.get("establishmentId") ?? ""), {
      levelBasis: f.has("levelBasis") ? String(f.get("levelBasis")) : undefined,
      expiryAlertDays: f.has("expiryAlertDays") ? String(f.get("expiryAlertDays")) : undefined,
    });
    revalidatePath("/stocks", "layout");
    revalidatePath("/alertes");
    if (f.has("levelBasis"))
      return {
        status: "success",
        message:
          r.levelBasis === "theorique"
            ? "Enregistré : les états et les quantités à commander suivent le stock théorique quand il est calculable."
            : "Enregistré : les états et les quantités à commander suivent le stock compté.",
      };
    return {
      status: "success",
      message:
        r.expiryAlertDays === 0
          ? "Enregistré : alerte le jour de la date limite."
          : `Enregistré : alerte ${pluriel(r.expiryAlertDays, "jour")} avant la date limite.`,
    };
  } catch (e) {
    if (e instanceof TheoreticalStockError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[stocks/preferences]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
