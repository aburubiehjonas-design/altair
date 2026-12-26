"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PennylanePriceError,
  confirmInvoiceLabel,
  createItemFromInvoiceLabel,
} from "@/lib/services/finance/pennylane-prices";
import { ProductError } from "@/lib/services/purchasing/products-commun";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { messageSigne } from "@/lib/web/message-signe";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};
const back = (userId: string, est: string, msg: string, tone: "ok" | "err") =>
  `/achats/prix/pennylane?e=${encodeURIComponent(est)}&${tone}=${encodeURIComponent(messageSigne(userId, msg))}`;

function message(e: unknown): string {
  if (e instanceof ZodError) return "Formulaire incomplet : choisissez un article (ou une unité et une catégorie).";
  if (e instanceof PennylanePriceError || e instanceof ProductError || e instanceof PermissionDeniedError)
    return e.message;
  console.error("[prix pennylane]", e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
}

/** Relie un libellé de facture à un article (ou le marque « pas un produit stocké »). */
export async function linkLabelAction(f: FormData) {
  f = asForm(f);
  return quietAction("linkLabelAction", async () => {
    const s = await requirePage("purchases.manage");
    const est = str(f, "establishmentId");
    let target: string;
    try {
      const choice = str(f, "itemId");
      const r = await confirmInvoiceLabel(s.ctx, {
        establishmentId: est,
        supplier: str(f, "supplier") || null,
        label: str(f, "label"),
        itemId: choice === "ignore" ? null : choice,
      });
      target = back(
        s.user.id,
        est,
        choice === "ignore"
          ? "Libellé ignoré pour les prochaines factures."
          : r.linked
            ? `Relié : ${pluriel(r.linked, "ligne")} de facture ${r.linked > 1 ? "donnent" : "donne"} maintenant un prix.`
            : "Relié. Aucune ligne de facture ne donne encore de prix pour cet article.",
        "ok",
      );
    } catch (e) {
      target = back(s.user.id, est, message(e), "err");
    }
    revalidatePath("/achats/prix/pennylane");
    redirect(target);
  });
}

/** Crée l'article d'un libellé encore inconnu et le relie. */
export async function createItemAction(f: FormData) {
  f = asForm(f);
  return quietAction("createItemAction", async () => {
    const s = await requirePage("purchases.manage");
    const est = str(f, "establishmentId");
    let target: string;
    try {
      await createItemFromInvoiceLabel(s.ctx, {
        establishmentId: est,
        supplier: str(f, "supplier") || null,
        label: str(f, "label"),
        name: str(f, "name"),
        unit: str(f, "unit") as never,
        category: str(f, "category") as never,
      });
      target = back(
        s.user.id,
        est,
        `Article « ${str(f, "name")} » créé et relié : son prix suit maintenant les factures.`,
        "ok",
      );
    } catch (e) {
      target = back(s.user.id, est, message(e), "err");
    }
    revalidatePath("/achats/prix/pennylane");
    redirect(target);
  });
}
