"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PayableError, setPayDecision } from "@/lib/services/payables";

/** « Bon à payer », « Ne pas payer » ou « Auto » sur une facture : un clic, retour à la même liste. */
export async function payDecisionAction(f: FormData): Promise<void> {
  const s = await requirePage("bank.manage");
  const id = String(f.get("id") ?? "");
  const d = String(f.get("decision") ?? "");
  const back = String(f.get("back") ?? "/finance/a-payer");
  try {
    await setPayDecision(s.ctx, id, d === "pay" || d === "hold" ? d : null, d === "hold" ? String(f.get("reason") ?? "") : null);
  } catch (e) {
    if (!(e instanceof PayableError)) throw e;
  }
  revalidatePath("/finance/a-payer");
  redirect(back.startsWith("/finance/a-payer") ? back : "/finance/a-payer");
}
