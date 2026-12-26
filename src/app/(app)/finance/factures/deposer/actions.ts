"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { sniff } from "@/lib/services/finance/invoice-detail";
import { pennylaneSuppliers } from "@/lib/services/finance/pennylane-lists";
import { PennylaneAlreadySentError } from "@/lib/services/finance/pennylane-write-commun";
import {
  checkNewInvoice,
  createSupplierInPennylane,
  importInvoiceToPennylane,
} from "@/lib/services/finance/pennylane-write-creation";
import { matchInvoiceToTransaction } from "@/lib/services/finance/pennylane-write-banque";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

const MAX = 5 * 1024 * 1024;

/** Déposer une facture fournisseur dans Pennylane : un clic, une écriture, retour avec un code fixe. */
export async function depositAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  const est = String(f.get("e") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(est)) redirect("/finance/factures/deposer");
  const txParam = /^[0-9a-f-]{36}$/i.test(String(f.get("tx") ?? "")) ? `&tx=${String(f.get("tx"))}` : "";
  const back = (code: string) => redirect(`/finance/factures/deposer?e=${est}${txParam}&pl=${code}`);
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return back("fichier");
  if (file.size > MAX) return back("trop_gros");
  const bytes = await octetsRecus(file);
  const type = sniff(bytes);
  if (!type) return back("fichier");
  const tx = String(f.get("tx") ?? "");
  const withTx = /^[0-9a-f-]{36}$/i.test(tx);
  const typed = {
    date: String(f.get("date") ?? ""),
    deadline: String(f.get("deadline") ?? ""),
    amountTtc: String(f.get("amount") ?? ""),
    vatRate: String(f.get("vat") ?? ""),
    second: String(f.get("amount2") ?? "").trim()
      ? { amountTtc: String(f.get("amount2")), vatRate: String(f.get("vat2") ?? "") }
      : null,
  };
  let id: string;
  try {
    // Montants et dates d'abord : une saisie refusée ne doit pas laisser un fournisseur créé pour rien.
    checkNewInvoice(typed);
    let supplierId = String(f.get("supplier") ?? "");
    let supplierName = "";
    if (supplierId === "nouveau") {
      supplierName = String(f.get("newSupplier") ?? "").trim();
      if (!supplierName) return back("fournisseur");
      supplierId = await createSupplierInPennylane(s.ctx, est, {
        name: supplierName,
        siret: null,
        vatNumber: null,
        email: null,
        address: null,
      });
    } else {
      const found = (await pennylaneSuppliers(s.ctx, est))?.find((x) => x.id === supplierId);
      if (!found) return back("fournisseur");
      supplierName = found.name;
    }
    const ext = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : "jpg";
    id = await importInvoiceToPennylane(s.ctx, est, {
      file: { bytes, name: `facture.${ext}`, type },
      supplierId,
      supplierName,
      number: String(f.get("number") ?? "") || null,
      ...typed,
    });
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    if (e instanceof PennylaneAlreadySentError) return back(e.state === "fait" ? "deja_fait" : "interrompu");
    return back(e.status === 403 ? "droit" : e.status === 409 ? "pas_pret" : e.status === 422 ? "refusee" : "erreur");
  }
  revalidatePath("/finance/factures");
  const saved = /^[0-9a-f-]{36}$/i.test(id);
  if (withTx && saved) {
    try {
      await matchInvoiceToTransaction(s.ctx, tx, id);
    } catch (e) {
      // La facture est bien déposée : seul le lien avec le paiement manque, ne pas faire croire à un échec complet.
      if (!(e instanceof PennylaneError)) throw e;
      redirect(`/finance/factures/${id}?pl=deposee_non_reliee`);
    }
    revalidatePath("/banque/mouvements");
    redirect(`/banque/mouvements/${tx}?pl=justifiee`);
  }
  redirect(saved ? `/finance/factures/${id}?pl=deposee` : "/finance/factures?pl=deposee");
}
