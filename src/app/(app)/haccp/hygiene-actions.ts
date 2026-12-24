"use server";
import { revalidatePath } from "next/cache";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { checkRecallsNow } from "@/lib/services/haccp/product-recalls";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { toHygieneError } from "./hygiene-errors";

export async function checkRecallsNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let r: { opened: number; checked: number };
  try {
    r = await checkRecallsNow(s.ctx, String(f.get("establishmentId") ?? ""));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: r.opened
      ? `${r.opened > 1 ? `${r.opened} nouveaux rappels concernent` : "Un nouveau rappel concerne"} vos produits : voir ci-dessous.`
      : `${pluriel(r.checked, "rappel récent comparé")} à vos produits : aucun nouveau produit concerné.`,
  };
}
