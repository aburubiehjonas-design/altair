"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { deleteTrame, uploadTrames } from "@/lib/services/team/contract-trames";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { TrameError } from "@/lib/team/contract-trames";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const refresh = (establishmentId: string) => {
  revalidatePath("/equipe/employeur");
  revalidatePath("/rh/trames");
  revalidatePath(`/administration/etablissements/${establishmentId}`);
};

/** Trames de l'établissement (v0.656) : un zip ou un ou plusieurs .docx, chaque fichier contrôlé avant d'être gardé. */
export async function uploadTramesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const establishmentId = String(f.get("establishmentId") ?? "");
  const files = await Promise.all(
    f
      .getAll("files")
      .filter((x): x is File => x instanceof File && x.size > 0)
      .map(async (x) => ({ name: x.name, bytes: await octetsRecus(x) })),
  );
  if (!files.length) return { status: "error", message: "Choisissez le zip des trames ou des fichiers Word (.docx)." };
  try {
    const r = await uploadTrames(s.ctx, establishmentId, files);
    refresh(establishmentId);
    const replaced = r.saved.filter((x) => x.replaced).length;
    const ok = `${r.saved.length} trame${r.saved.length > 1 ? "s" : ""} enregistrée${r.saved.length > 1 ? "s" : ""}${replaced ? `, dont ${pluriel(replaced, "remplacée")}` : ""}.`;
    const ko = r.rejected.length
      ? ` Refusé : ${r.rejected.map((x) => `${x.fileName} (${x.reason.replace(/\.$/, "")})`).join(" ; ")}.`
      : "";
    return { status: r.saved.length ? "success" : "error", message: `${ok}${ko}`.slice(0, 1500) };
  } catch (e) {
    if (e instanceof TrameError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[trames]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function deleteTrameAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const establishmentId = String(f.get("establishmentId") ?? "");
  try {
    await deleteTrame(s.ctx, establishmentId, String(f.get("position") ?? ""));
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[trames]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
  }
  refresh(establishmentId);
  return { status: "success", message: "Trame retirée : ce poste reprend le modèle de contrat ALTAIR." };
}
