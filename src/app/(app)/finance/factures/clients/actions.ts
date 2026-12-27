"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { codePostalSerre } from "@/lib/contact";
import { PennylaneError } from "@/lib/pennylane/client";
import { pennylaneCustomers } from "@/lib/services/finance/pennylane-lists";
import { PennylaneAlreadySentError } from "@/lib/services/finance/pennylane-write-commun";
import {
  checkCustomerInvoice,
  createCustomerInPennylane,
  createCustomerInvoiceInPennylane,
  customerInvoiceAction,
  type SaleAction,
} from "@/lib/services/finance/pennylane-write-ventes";
import { asForm } from "@/lib/web/action-args";

const UUID = /^[0-9a-f-]{36}$/i;
const code = (e: PennylaneError) =>
  e instanceof PennylaneAlreadySentError
    ? e.state === "fait"
      ? "deja_fait"
      : "interrompu"
    : e.status === 403
      ? "droit"
      : e.status === 409
        ? "pas_pret"
        : e.status === 428
          ? "non_confirme"
          : /déjà envoyée/.test(e.message)
            ? "deja_envoyee"
            : /Adresse/.test(e.message)
              ? "adresse"
              : e.status === 422
                ? "refusee"
                : "erreur";

/** Finaliser, envoyer au client ou marquer payée : un clic, une écriture dans Pennylane, retour avec un code fixe. */
export async function saleAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  const id = String(f.get("id") ?? "");
  const action = String(f.get("action") ?? "") as SaleAction;
  const ok: Record<SaleAction, string> = { finalize: "finalisee", send: "envoyee", paid: "payee" };
  let msg = ok[action] ?? "erreur";
  try {
    if (!UUID.test(id) || !(action in ok)) throw new PennylaneError("Geste inconnu.", 422);
    // Audit Finance FI-02 (v0.600) : finaliser, envoyer et marquer payée passent tous par la fenêtre « Confirmer ».
    if (f.get("confirm") !== "1") throw new PennylaneError("Geste non confirmé.", 428);
    await customerInvoiceAction(s.ctx, id, action);
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    msg = code(e);
  }
  revalidatePath("/finance/factures/clients");
  redirect(`/finance/factures/clients?pl=${msg}`);
}

/** Nouvelle facture client (brouillon ou finalisée), avec au besoin un nouveau client créé dans Pennylane. */
export async function newSaleAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  const est = String(f.get("e") ?? "");
  if (!UUID.test(est)) redirect("/finance/factures/clients");
  const back = (c: string) => redirect(`/finance/factures/clients/nouvelle?e=${est}&pl=${c}`);
  const v = (k: string) => String(f.get(k) ?? "");
  const typed = {
    date: v("date"),
    deadline: v("deadline"),
    lines: [0, 1, 2, 3, 4].map((i) => ({
      label: v(`l${i}`),
      quantity: v(`q${i}`),
      unitPriceHt: v(`p${i}`),
      vatRate: v(`t${i}`),
    })),
  };
  try {
    // Dates et lignes d'abord : une saisie refusée ne doit pas laisser un client créé pour rien.
    checkCustomerInvoice(typed);
    let customerId = v("customer");
    let customerName = "";
    if (customerId === "nouveau") {
      const type = v("ctype") === "individual" ? "individual" : "company";
      customerName = type === "company" ? v("cname").trim() : `${v("cfirst").trim()} ${v("clast").trim()}`.trim();
      customerId = await createCustomerInPennylane(s.ctx, est, {
        type,
        name: v("cname"),
        firstName: v("cfirst"),
        lastName: v("clast"),
        email: v("cemail") || null,
        address: { address: v("caddress"), postalCode: codePostalSerre(v("cpostal")), city: v("ccity") },
      });
    } else {
      const found = (await pennylaneCustomers(s.ctx, est))?.find((c) => c.id === customerId);
      if (!found) return back("client");
      customerName = found.name;
    }
    await createCustomerInvoiceInPennylane(s.ctx, est, {
      customerId,
      customerName,
      ...typed,
      label: v("label") || null,
      draft: v("mode") !== "finalize",
    });
  } catch (e) {
    // Établissement hors de son périmètre (envoi fabriqué) : un refus lisible, pas une page d'erreur.
    if (e instanceof PermissionDeniedError) redirect("/finance/factures/clients?pl=refusee");
    if (!(e instanceof PennylaneError)) throw e;
    return back(code(e));
  }
  revalidatePath("/finance/factures/clients");
  redirect(`/finance/factures/clients?pl=${v("mode") === "finalize" ? "creee_finalisee" : "creee"}`);
}
