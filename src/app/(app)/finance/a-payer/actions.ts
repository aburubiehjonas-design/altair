"use server";
import { noteRefusal } from "@/lib/actions/refusal";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PayableError, setPayDecision } from "@/lib/services/finance/payables";
import { PennylaneError } from "@/lib/pennylane/client";
import { markPaidInPennylane } from "@/lib/services/finance/pennylane-write";
import { asForm } from "@/lib/web/action-args";
import { isMissingResource, refusalText } from "@/lib/actions/quiet";

/** « Bon à payer », « Ne pas payer » ou « Auto » sur une facture : un clic, retour à la même liste. */
export async function payDecisionAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  const id = String(f.get("id") ?? "");
  const d = String(f.get("decision") ?? "");
  const back = String(f.get("back") ?? "/finance/a-payer");
  try {
    await setPayDecision(
      s.ctx,
      id,
      d === "pay" || d === "hold" ? d : null,
      d === "hold" ? String(f.get("reason") ?? "") : null,
    );
  } catch (e) {
    if (!(e instanceof PayableError) && !isMissingResource(e)) throw e;
    await noteRefusal(refusalText(e));
  }
  revalidatePath("/finance/a-payer");
  redirect(back.startsWith("/finance/a-payer") ? back : "/finance/a-payer");
}

/** « Payée hors Pennylane » (chèque, espèces) : marque la facture payée dans Pennylane, sur un clic (lot 6). */
export async function markPaidAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  const back = String(f.get("back") ?? "/finance/a-payer");
  let code = "payee";
  try {
    // Audit Finance FI-02 (v0.600) : marquée payée seulement après la fenêtre « Confirmer ».
    if (f.get("confirm") !== "1") throw new PennylaneError("Geste non confirmé.", 428);
    await markPaidInPennylane(s.ctx, String(f.get("id") ?? ""));
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    code =
      e.status === 428 ? "non_confirme" : e.status === 403 ? "lecture_seule" : e.status === 422 ? "refusee" : "erreur";
  }
  revalidatePath("/finance/a-payer");
  const url = new URL(back.startsWith("/finance/a-payer") ? back : "/finance/a-payer", "http://x");
  url.searchParams.set("pl", code);
  redirect(`${url.pathname}${url.search}`);
}
