"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { operationDetail } from "@/lib/services/finance/bank-operations";
import { pennylaneAllCategories } from "@/lib/services/finance/pennylane-lists";
import {
  categorizeTransactionInPennylane,
  matchInvoiceToTransaction,
  unmatchInvoiceFromTransaction,
} from "@/lib/services/finance/pennylane-write-banque";
import { asForm } from "@/lib/web/action-args";

/** Chaque geste : un clic, une seule écriture dans Pennylane, retour sur l'opération avec un code fixe. */
async function run(
  f: FormData,
  ok: string,
  act: (id: string, ctx: Awaited<ReturnType<typeof requirePage>>) => Promise<unknown>,
) {
  const s = await requirePage("pennylane.write");
  const id = String(f.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/banque/mouvements");
  let msg = ok;
  try {
    await act(id, s);
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    msg = e.status === 403 ? "droit" : e.status === 422 ? "refusee" : "erreur";
  }
  revalidatePath(`/banque/mouvements/${id}`);
  revalidatePath("/banque/mouvements");
  redirect(`/banque/mouvements/${id}?pl=${msg}`);
}

export async function categoryAction(f: FormData): Promise<void> {
  f = asForm(f);
  await run(f, "categorie", async (id, s) => {
    const d = await operationDetail(s.ctx, id);
    const list = d ? await pennylaneAllCategories(s.ctx, d.record.establishmentId) : null;
    const cat = list?.find((c) => c.id === String(f.get("category") ?? ""));
    if (!cat) throw new PennylaneError("Catégorie inconnue.", 422);
    return categorizeTransactionInPennylane(s.ctx, id, cat);
  });
}

export async function matchAction(f: FormData): Promise<void> {
  f = asForm(f);
  await run(f, "justifiee", (id, s) => matchInvoiceToTransaction(s.ctx, id, String(f.get("invoice") ?? "")));
}

export async function unmatchAction(f: FormData): Promise<void> {
  f = asForm(f);
  await run(f, "defait", (id, s) =>
    unmatchInvoiceFromTransaction(s.ctx, id, {
      type: f.get("type") === "customer" ? "customer" : "supplier",
      id: String(f.get("invoice") ?? ""),
    }),
  );
}
