"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { isDisputeReason, setEInvoiceStatus, type EInvoiceAction } from "@/lib/services/finance/pennylane-write";
import { asForm } from "@/lib/web/action-args";
import { connu, valeurDe } from "@/lib/format/dictionnaire";

const ACTIONS: Record<EInvoiceAction, string> = {
  dispute: "contestee",
  refuse_duplicate: "refusee_doublon",
  approve: "retiree",
};

/**
 * Contester, refuser (doublon) ou retirer la contestation dans Pennylane : un clic de la personne, après la
 * confirmation affichée (champ « confirm »), jamais automatique. Audit Finance F-06/F-07.
 */
export async function disputeAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  const back = String(f.get("back") ?? "/finance/factures");
  const action = String(f.get("action") ?? "dispute") as EInvoiceAction;
  const reason = f.get("reason");
  let msg = valeurDe<string>(ACTIONS, action) ?? "erreur";
  try {
    if (!connu(ACTIONS, action) || f.get("confirm") !== "1") throw new PennylaneError("Geste non confirmé.");
    if (action === "dispute" && !isDisputeReason(reason)) throw new PennylaneError("Motif inconnu.");
    await setEInvoiceStatus(
      s.ctx,
      String(f.get("id") ?? ""),
      action,
      action === "dispute" && isDisputeReason(reason) ? reason : null,
    );
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    msg =
      e.status === 403
        ? "lecture_seule"
        : e.status === 422
          ? /électronique/.test(e.message)
            ? "pas_electronique"
            : "refusee"
          : "erreur";
  }
  revalidatePath("/finance/factures");
  const url = new URL(back.startsWith("/finance/factures") ? back : "/finance/factures", "http://x");
  url.searchParams.set("pl", msg);
  redirect(`${url.pathname}${url.search}`);
}
