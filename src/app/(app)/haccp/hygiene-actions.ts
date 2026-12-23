"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { checkRecallsNow } from "@/lib/services/haccp/product-recalls";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

export async function toHygieneError(e: unknown): Promise<FormState> {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp hygiène]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function checkRecallsNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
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
