"use server";
import { revalidatePath } from "next/cache";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ExpressCountError, saveExpressCount } from "@/lib/services/purchasing/express-count";
import { asForm } from "@/lib/web/action-args";

export type ExpressState = { status: "idle" | "success" | "error"; message: string | null };

/** Inventaire express (lot 3 de l'audit Achats, A-21) : enregistre le comptage puis affiche les écarts. */
export async function saveExpressCountAction(_p: ExpressState, f: FormData): Promise<ExpressState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const est = String(f.get("establishmentId") ?? "");
    const counts = [...f.entries()]
      .filter(([k]) => k.startsWith("q:"))
      .map(([k, v]) => ({
        itemId: k.slice(2),
        quantity: String(v),
        unit: String(f.get(`u:${k.slice(2)}`) ?? "") || undefined,
      }));
    try {
      await saveExpressCount(s.ctx, est, counts);
    } catch (e) {
      if (e instanceof ExpressCountError) return { status: "error", message: e.message };
      if (e instanceof PermissionDeniedError)
        return { status: "error", message: "Votre accès ne permet pas de compter ce stock. Demandez à la direction." };
      console.error("[inventaire express]", e);
      return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
    }
    // Le bouton retour montre la liste gardée par le navigateur : sans ceci, elle ignore ce qui vient d'être créé (C11-165).
    revalidatePath("/stocks", "layout");
    redirect(`/stocks/inventaires/express?e=${encodeURIComponent(est)}&fait=1`);
  });
}
