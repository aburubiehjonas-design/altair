"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import {
  categorizeInPennylane,
  linkOrderInPennylane,
  markPaidInPennylane,
  markToBePaidInPennylane,
  matchTransactionInPennylane,
  unmatchTransactionInPennylane,
  updateInvoiceInPennylane,
  validateAccountingInPennylane,
} from "@/lib/services/finance/pennylane-write";
import { orderForPennylane } from "@/lib/services/finance/invoice-detail";
import { pennylaneCategories } from "@/lib/services/finance/pennylane-lists";
import { getInvoiceEstablishment } from "@/lib/services/finance/invoice-detail";

/** Chaque geste : un clic d'une personne, une seule écriture dans Pennylane, puis retour sur la facture avec un code fixe. */
async function run(
  f: FormData,
  ok: string,
  act: (id: string, ctx: Awaited<ReturnType<typeof requirePage>>) => Promise<unknown>,
) {
  const s = await requirePage("pennylane.write");
  const id = String(f.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/finance/factures");
  let msg = ok;
  try {
    await act(id, s);
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    msg =
      e.status === 403
        ? "droit"
        : /TVA manquante/.test(e.message)
          ? "tva"
          : /Adresse/.test(e.message)
            ? "adresse"
            : /déjà reliée/.test(e.message)
              ? "deja_reliee"
              : e.status === 422
                ? "refusee"
                : "erreur";
  }
  revalidatePath(`/finance/factures/${id}`);
  revalidatePath("/finance/factures");
  redirect(`/finance/factures/${id}?pl=${msg}`);
}

export async function editAction(f: FormData): Promise<void> {
  await run(f, "modifiee", (id, s) =>
    updateInvoiceInPennylane(s.ctx, id, {
      number: String(f.get("number") ?? ""),
      date: String(f.get("date") ?? ""),
      deadline: String(f.get("deadline") ?? "") || null,
      label: String(f.get("label") ?? "") || null,
    }),
  );
}

export async function payStatusAction(f: FormData): Promise<void> {
  const paid = f.get("status") === "paid";
  await run(f, paid ? "payee" : "a_payer", (id, s) =>
    paid ? markPaidInPennylane(s.ctx, id) : markToBePaidInPennylane(s.ctx, id),
  );
}

export async function matchAction(f: FormData): Promise<void> {
  await run(f, "rapprochee", (id, s) => matchTransactionInPennylane(s.ctx, id, String(f.get("transaction") ?? "")));
}

export async function linkOrderAction(f: FormData): Promise<void> {
  await run(f, "commande_reliee", async (id, s) => {
    const orderId = String(f.get("order") ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new PennylaneError("Commande introuvable.", 404);
    const order = await orderForPennylane(s.ctx, orderId, s.org?.name ?? "ALTAIR");
    return linkOrderInPennylane(s.ctx, id, order);
  });
}

export async function unmatchAction(f: FormData): Promise<void> {
  await run(f, "defait", (id, s) => unmatchTransactionInPennylane(s.ctx, id, String(f.get("transaction") ?? "")));
}

export async function categoryAction(f: FormData): Promise<void> {
  await run(f, "categorie", async (id, s) => {
    const est = await getInvoiceEstablishment(s.ctx, id);
    const list = est ? await pennylaneCategories(s.ctx, est) : null;
    const cat = list?.find((c) => c.id === String(f.get("category") ?? ""));
    if (!cat) throw new PennylaneError("Catégorie inconnue.", 422);
    return categorizeInPennylane(s.ctx, id, cat);
  });
}

export async function validateAction(f: FormData): Promise<void> {
  await run(f, "validee", (id, s) => validateAccountingInPennylane(s.ctx, id));
}
