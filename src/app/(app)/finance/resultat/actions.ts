"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { setDoubleCountDecision } from "@/lib/services/finance/expenses";
import { asForm } from "@/lib/web/action-args";

/** « Garder » / « Exclure » une charge suspecte de double comptage depuis la page Résultat (FIN-RESULT-002, décision auditée). */
export async function resultDoubleCountAction(form: FormData): Promise<void> {
  form = asForm(form);
  return quietAction("resultDoubleCountAction", async () => {
    const s = await requirePage("expenses.create");
    const raw = String(form.get("decision") ?? "");
    const decision = raw === "keep" || raw === "exclude" ? raw : null;
    await setDoubleCountDecision(s.ctx, {
      id: String(form.get("id") ?? ""),
      decision,
      reason: String(form.get("reason") ?? ""),
    });
    revalidatePath("/", "layout");
  });
}
