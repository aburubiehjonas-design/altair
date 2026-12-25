"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import { submitCart, type CartInput, type CartResult } from "@/lib/services/purchasing/order-catalog";
import {
  getSharedCart,
  saveSharedCart,
  type SharedCart,
  type SharedCartLine,
} from "@/lib/services/purchasing/purchase-cart";
import { asForm, asText } from "@/lib/web/action-args";

export type CartState = { status: "idle" | "success" | "error"; message: string | null; results: CartResult[] };

export async function submitCartAction(_p: CartState, f: FormData): Promise<CartState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let payload: CartInput;
  try {
    payload = JSON.parse(String(f.get("payload") ?? "{}")) as CartInput;
  } catch {
    return { status: "error", message: "Panier illisible : rechargez la page.", results: [] };
  }
  try {
    const results = await submitCart(s.ctx, payload, s.org.name);
    revalidatePath("/achats", "layout");
    // Même panier reçu deux fois (réseau coupé, double appui) : rien n'est reparti (ACH100-05).
    if (results.length && results.every((r) => r.alreadySubmitted))
      return {
        status: "success",
        results,
        // Contre-audit du 23/12 : une vraie seconde commande identique ne doit pas être absorbée sans le dire.
        message: results.some((r) => r.sameCart)
          ? "Un panier identique vient d'être commandé : rien n'est reparti. Pour en commander un second, ouvrez la commande puis « Commander à nouveau »."
          : "Ce panier était déjà parti : rien n'a été renvoyé au fournisseur.",
      };
    const n = results.length,
      w = results.filter((r) => r.pendingApproval).length,
      // Audit Achats AC-01 (18/12/2026) : « envoyée » seulement si l'e-mail est parti en file chez le fournisseur ;
      // une commande validée sans e-mail est « à transmettre », un bon refusé reste en brouillon (AC-03).
      mailed = results.filter((r) => r.number && r.mail?.emailed).length,
      manual = results.filter((r) => r.number && !r.mail?.emailed).length,
      failed = results.filter((r) => r.error).length;
    const plural = (k: number, one: string, many: string) => `${k} ${k > 1 ? many : one}`;
    const parts = [
      mailed ? plural(mailed, "commande envoyée", "commandes envoyées") : "",
      manual ? `${plural(manual, "commande", "commandes")} à transmettre vous-même` : "",
      w ? `${w} à valider (budget dépassé)` : "",
      failed ? `${plural(failed, "bon resté", "bons restés")} en brouillon` : "",
    ].filter(Boolean);
    return {
      status: "success",
      results,
      message: payload.send
        ? `${parts.join(" · ")}.`
        : `${n} brouillon${n > 1 ? "s" : ""} enregistré${n > 1 ? "s" : ""}.`,
    };
  } catch (e) {
    if (e instanceof ZodError)
      return {
        status: "error",
        message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · "),
        results: [],
      };
    if (e instanceof OrderError || e instanceof FinancialInputError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message, results: [] };
    console.error("[panier]", e);
    return {
      status: "error",
      message: "Erreur technique : aucune commande n'a été créée. Réessayez dans un instant.",
      results: [],
    };
  }
}

/** Panier partagé (lot 2, A-16) : lecture et enregistrement depuis la tablette ou le téléphone. Hors ligne, l'appel échoue et le panier reste sur l'appareil. */
export async function loadSharedCartAction(establishmentId: string): Promise<SharedCart | null> {
  establishmentId = asText(establishmentId);
  const s = await requirePage("purchases.manage");
  try {
    return await getSharedCart(s.ctx, establishmentId);
  } catch (e) {
    console.error("[panier partagé]", e);
    return null;
  }
}
export async function saveSharedCartAction(input: {
  establishmentId: string;
  lines: SharedCartLine[];
  baseVersion: number;
  force?: boolean;
}): Promise<{ saved: boolean; cart: SharedCart } | null> {
  const s = await requirePage("purchases.manage");
  try {
    return await saveSharedCart(s.ctx, input);
  } catch (e) {
    console.error("[panier partagé]", e);
    return null;
  }
}
