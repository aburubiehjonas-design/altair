"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { postingByCode } from "@/lib/compliance/postings";
import { ComplianceError } from "@/lib/services/compliance";
import { savePosting } from "@/lib/services/compliance-postings";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** RH › Affichage obligatoire (v0.393) : affiches destinées aux salariés, avec les droits RH. */
export async function saveRhPostingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const model = postingByCode(str(f, "code"));
  const values = Object.fromEntries((model?.fields ?? []).map((x) => [x.key, str(f, `v_${x.key}`)]));
  try {
    await savePosting(s.ctx, { establishmentId: str(f, "establishmentId"), code: str(f, "code"), values, location: str(f, "location") }, undefined, { rh: true });
  } catch (e) {
    if (e instanceof ComplianceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[rh affichages]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/rh/affichages");
  return { status: "success", message: "Enregistré." };
}
