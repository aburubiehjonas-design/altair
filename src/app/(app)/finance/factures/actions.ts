"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { disputeInPennylane, isDisputeReason } from "@/lib/services/pennylane-write";

/** « Contester dans Pennylane » : un clic de la personne, motif choisi ; jamais automatique. */
export async function disputeAction(f: FormData): Promise<void> {
  const s = await requirePage("bank.manage");
  const back = String(f.get("back") ?? "/finance/factures");
  const reason = f.get("reason");
  let msg = "contestee";
  try {
    if (!isDisputeReason(reason)) throw new PennylaneError("Motif inconnu.");
    await disputeInPennylane(s.ctx, String(f.get("id") ?? ""), reason);
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    msg = e.status === 403 ? "lecture_seule" : e.status === 422 ? "refusee" : "erreur";
  }
  revalidatePath("/finance/factures");
  const url = new URL(back.startsWith("/finance/factures") ? back : "/finance/factures", "http://x");
  url.searchParams.set("pl", msg);
  redirect(`${url.pathname}${url.search}`);
}
