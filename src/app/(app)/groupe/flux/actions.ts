"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { IntercompanyError, addFlow, cancelFlow, resolveSuggestion } from "@/lib/services/team/intercompany";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("bank.manage");
  try {
    const message = await fn(s.ctx);
    revalidatePath("/groupe/flux");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof IntercompanyError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[flux groupe]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

export async function addFlowAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await addFlow(ctx, {
      payerCompanyId: str(f, "payerCompanyId"),
      payeeCompanyId: str(f, "payeeCompanyId"),
      kind: str(f, "kind"),
      label: str(f, "label"),
      flowDate: str(f, "flowDate"),
      amountHt: str(f, "amountHt"),
      vatAmount: str(f, "vatAmount"),
      agreementRef: str(f, "agreementRef"),
    });
    return "Flux enregistré.";
  });
}
export async function cancelFlowAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    await cancelFlow(ctx, str(f, "id"), str(f, "reason"));
    return "Flux annulé (il reste tracé avec le motif).";
  });
}
export async function resolveSuggestionAction(_p: FormState, f: FormData) {
  return run(async (ctx) => {
    const ignore = str(f, "ignore") === "1";
    await resolveSuggestion(
      ctx,
      { source: str(f, "source") as "facture", id: str(f, "id"), kind: str(f, "kind"), ignore },
      todayParis(),
    );
    return ignore ? "Ignoré : cette pièce ne sera plus proposée." : "Ajouté aux flux entre sociétés.";
  });
}
