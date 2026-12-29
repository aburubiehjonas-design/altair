"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { remindCreditRequest } from "@/lib/services/finance/credit-auto";
import { CreditRequestError } from "@/lib/services/finance/credit-requests-commun";
import { asForm } from "@/lib/web/action-args";

/** « Relancer » (ou « Envoyer » si la demande n'est pas encore partie) depuis le contrôle des commandes : un seul clic. */
export async function remindCreditAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const id = String(f.get("id") ?? "");
  const back = String(f.get("back") ?? "/achats/controle");
  let ok: string;
  try {
    const r = await remindCreditRequest(s.ctx, id, s.org.name);
    ok = r.emailed ? "envoyee" : r.reason;
  } catch (e) {
    if (!(e instanceof CreditRequestError)) console.error("[contrôle des commandes] relance", e);
    ok = "erreur";
  }
  revalidatePath("/achats", "layout");
  const safe = back.startsWith("/achats/controle") ? back : "/achats/controle";
  redirect(`${safe}${safe.includes("?") ? "&" : "?"}relance=${ok}`);
}
