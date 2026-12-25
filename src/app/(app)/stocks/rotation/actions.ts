"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { TheoreticalStockError, saveRotationSettings } from "@/lib/services/purchasing/theoretical-stock";
import { asForm } from "@/lib/web/action-args";
import { champsInchanges } from "@/lib/web/saisie-fusion";

export async function saveRotationAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    const r = await saveRotationSettings(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      { overstockDays: String(f.get("overstockDays") ?? ""), lookbackDays: String(f.get("lookbackDays") ?? "") },
      undefined,
      champsInchanges(f),
    );
    revalidatePath("/stocks", "layout");
    revalidatePath("/alertes");
    return {
      status: "success",
      message:
        r.overstockDays === null
          ? "Réglages enregistrés : aucun seuil de surstock, donc aucune alerte."
          : `Réglages enregistrés : alerte quand un produit a plus de ${r.overstockDays} jours de stock.`,
    };
  } catch (e) {
    if (e instanceof TheoreticalStockError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[stocks/rotation]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
