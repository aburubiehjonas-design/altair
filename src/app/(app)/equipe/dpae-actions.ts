"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DpaeError, attachDpaeReceipt, declareDpae } from "@/lib/services/dpae";
import { SpaceError } from "@/lib/services/employee-space";
import { TeamError } from "@/lib/services/team";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof DpaeError || e instanceof SpaceError || e instanceof TeamError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[dpae]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
function refresh() {
  revalidatePath("/equipe", "layout");
  revalidatePath("/conformite", "layout");
  revalidatePath("/alertes");
}

/** « Déclarer la DPAE » : préparée depuis la fiche et le contrat, rangée dans le dossier. Rien n'est envoyé à l'URSSAF. */
export async function declareDpaeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  let r;
  try { r = await declareDpae(s.ctx, str(f, "contractId"), { hireTime: str(f, "hireTime") || null }); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: r.fileId ? "DPAE prête et rangée dans le dossier du salarié. Déposez-la en ligne, puis rangez l'accusé de réception ici." : "DPAE préparée." };
}

/** Accusé de réception déposé : classé dans le dossier du salarié, DPAE enregistrée sur le contrat. */
export async function attachDpaeReceiptAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez l'accusé de réception (PDF ou photo)." };
  try {
    await attachDpaeReceipt(s.ctx, str(f, "contractId"), { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), declaredOn: str(f, "declaredOn") || null, reference: str(f, "reference") || null });
  } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Accusé rangé dans le dossier du salarié : DPAE enregistrée." };
}
