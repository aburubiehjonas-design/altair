"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { ExpiryError, addExpiryLot, closeExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { recalledLotNotice } from "@/lib/services/haccp/haccp-alerts";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ExpiryError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[stocks/dates-limites]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function addExpiryLotAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await addExpiryLot(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        itemId: str(f, "itemId"),
        kind: str(f, "kind") as "dlc" | "ddm",
        expiresOn: str(f, "expiresOn"),
        receivedOn: str(f, "receivedOn"),
        quantity: str(f, "quantity"),
        unit: str(f, "unit") || undefined,
        lotNumber: str(f, "lotNumber"),
      });
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/stocks", "layout");
    revalidatePath("/alertes");
    // Lot sous un rappel encore ouvert : dit tout de suite, comme à l'étiquette et à la livraison (C01-383).
    const rappel = hasPermission(s.ctx, "haccp.view") ? await recalledLotNotice(s.ctx, str(f, "lotNumber")) : null;
    return { status: "success", message: rappel ? `Lot enregistré. ${rappel}` : "Lot enregistré." };
  });
}

export async function closeExpiryLotAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    await closeExpiryLot(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/stocks", "layout");
  revalidatePath("/alertes");
  return { status: "success", message: "Lot terminé : ALTAIR ne le surveille plus." };
}
