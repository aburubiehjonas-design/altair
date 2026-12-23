"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { sniff } from "@/lib/services/finance/invoice-detail";
import { pennylaneSuppliers } from "@/lib/services/finance/pennylane-lists";
import {
  createSupplierInPennylane,
  importInvoiceToPennylane,
  matchInvoiceToTransaction,
} from "@/lib/services/finance/pennylane-write";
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
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) return back("fichier");
  const tx = String(f.get("tx") ?? "");
  const withTx = /^[0-9a-f-]{36}$/i.test(tx);
  let id: string;
  try {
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
      date: String(f.get("date") ?? ""),
      deadline: String(f.get("deadline") ?? ""),
      amountTtc: String(f.get("amount") ?? ""),
      vatRate: String(f.get("vat") ?? ""),
      second: String(f.get("amount2") ?? "").trim()
        ? { amountTtc: String(f.get("amount2")), vatRate: String(f.get("vat2") ?? "") }
        : null,
    });
    if (withTx && /^[0-9a-f-]{36}$/i.test(id)) await matchInvoiceToTransaction(s.ctx, tx, id);
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    return back(e.status === 403 ? "droit" : e.status === 409 ? "pas_pret" : e.status === 422 ? "refusee" : "erreur");
  }
  revalidatePath("/finance/factures");
  if (withTx) {
    revalidatePath("/banque/mouvements");
    redirect(`/banque/mouvements/${tx}?pl=justifiee`);
  }
  redirect(/^[0-9a-f-]{36}$/i.test(id) ? `/finance/factures/${id}?pl=deposee` : "/finance/factures?pl=deposee");
}
