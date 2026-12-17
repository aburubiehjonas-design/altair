"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { OrderError } from "@/lib/services/purchasing/orders";
import { submitCart, type CartInput, type CartResult } from "@/lib/services/purchasing/order-catalog";
import {
  getSharedCart,
  saveSharedCart,
  type SharedCart,
  type SharedCartLine,
} from "@/lib/services/purchasing/purchase-cart";

export type CartState = { status: "idle" | "success" | "error"; message: string | null; results: CartResult[] };

export async function submitCartAction(_p: CartState, f: FormData): Promise<CartState> {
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
    const n = results.length,
      w = results.filter((r) => r.pendingApproval).length,
      ok = n - w;
    const sent = ok ? `${ok} commande${ok > 1 ? "s" : ""} envoyée${ok > 1 ? "s" : ""}` : "";
    const wait = w ? `${w} à valider (budget dépassé)` : "";
    return {
      status: "success",
      results,
      message: payload.send
        ? `${[sent, wait].filter(Boolean).join(" · ")}.`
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
    return { status: "error", message: "Erreur technique : aucune commande n'a été créée.", results: [] };
  }
}

/** Panier partagé (lot 2, A-16) : lecture et enregistrement depuis la tablette ou le téléphone. Hors ligne, l'appel échoue et le panier reste sur l'appareil. */
export async function loadSharedCartAction(establishmentId: string): Promise<SharedCart | null> {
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
