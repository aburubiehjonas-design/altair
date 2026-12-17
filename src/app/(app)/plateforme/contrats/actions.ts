"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { deleteTrame, uploadTrames } from "@/lib/services/team/contract-trames";
import { TrameError } from "@/lib/team/contract-trames";
import type { FormState } from "@/components/ui/action-form";

async function who() {
  const s = await requirePage();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

/** Dépôt des trames de l'avocat : un zip ou un ou plusieurs .docx ; chaque fichier est contrôlé avant d'être gardé. */
export async function uploadTramesAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await who();
  const files = await Promise.all(
    f
      .getAll("files")
      .filter((x): x is File => x instanceof File && x.size > 0)
      .map(async (x) => ({ name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) })),
  );
  if (!files.length) return { status: "error", message: "Choisissez le zip des trames ou des fichiers Word (.docx)." };
  try {
    const r = await uploadTrames(a.userId, files, a.meta);
    revalidatePath("/plateforme/contrats");
    const ok = `${r.saved.length} trame${r.saved.length > 1 ? "s" : ""} enregistrée${r.saved.length > 1 ? "s" : ""}.`;
    const ko = r.rejected.length
      ? ` Refusé : ${r.rejected.map((x) => `${x.fileName} (${x.reason})`).join(" ; ")}.`
      : "";
    return { status: r.saved.length ? "success" : "error", message: `${ok}${ko}`.slice(0, 1500) };
  } catch (e) {
    if (e instanceof PlatformAccessError) notFound();
    if (e instanceof TrameError) return { status: "error", message: e.message };
    console.error("[trames]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

export async function deleteTrameAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await who();
  try {
    await deleteTrame(a.userId, String(f.get("position") ?? ""), a.meta);
  } catch (e) {
    if (e instanceof PlatformAccessError) notFound();
    console.error("[trames]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié." };
  }
  revalidatePath("/plateforme/contrats");
  return { status: "success", message: "Trame retirée : ce poste reprend le modèle ALTAIR." };
}
