"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DirectoryError, PREFILL_LABELS, prefillEstablishmentFromSiret } from "@/lib/services/account/company-autofill";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SIRET tapé une fois : la fiche de l'établissement et de la société se remplit depuis l'annuaire public des entreprises. */
export async function prefillFromSiretAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  const establishmentId = String(f.get("establishmentId") ?? "");
  if (!UUID.test(establishmentId)) return { status: "error", message: "Restaurant non reconnu : rechargez la page." };
  try {
    const r = await prefillEstablishmentFromSiret(s.ctx, establishmentId, String(f.get("siret") ?? ""));
    revalidatePath("/connect/comptes");
    revalidatePath("/administration", "layout");
    revalidatePath("/");
    const list = r.filled.map((k) => PREFILL_LABELS[k] ?? k);
    const closed = r.record.closed ? " Attention : l'annuaire indique cet établissement comme fermé." : "";
    return {
      status: "success",
      message:
        (list.length ? `Rempli depuis l'annuaire : ${list.join(", ")}.` : "Fiche déjà complète : rien à remplacer.") +
        closed +
        (r.record.idcc ? " Convention collective à confirmer avec votre expert-comptable." : ""),
    };
  } catch (e) {
    if (e instanceof DirectoryError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[comptes]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
}
