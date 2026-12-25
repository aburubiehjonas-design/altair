"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { MediaError, removeItemPhoto, setItemPhoto } from "@/lib/services/marketing/media";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** Photo d'un produit déposée par le restaurant (v0.208) : remplace la photo trouvée automatiquement. */
export async function setItemPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  if (!hasPermission(s.ctx, "stock.manage") && !hasPermission(s.ctx, "purchases.manage"))
    return { status: "error", message: "Votre accès ne permet pas de changer ce produit. Demandez à la direction." };
  const id = String(f.get("id") ?? "");
  const remove = String(f.get("remove") ?? "") === "1";
  try {
    if (remove) await removeItemPhoto(s.ctx, id);
    else {
      const file = f.get("photo");
      if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez une photo." };
      await setItemPhoto(s.ctx, id, await octetsRecus(file));
    }
  } catch (e) {
    if (e instanceof MediaError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[produit-photo]", e);
    return {
      status: "error",
      message: "Erreur technique : la photo n'a pas été enregistrée. Réessayez dans un instant.",
    };
  }
  revalidatePath(`/stocks/produits/${id}`);
  revalidatePath("/achats/catalogue");
  return {
    status: "success",
    message: remove
      ? "Photo retirée : la photo trouvée automatiquement revient."
      : "Photo du produit enregistrée : elle s'affiche partout (Commander, panier, mercuriales, stock).",
  };
}
