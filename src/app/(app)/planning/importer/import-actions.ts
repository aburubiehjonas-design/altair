"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import { PlanningFileError } from "@/lib/imports/planning-file";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { type PlanningImport, importPlanningFile } from "@/lib/services/team/planning-import";
import { undoCopiedShifts } from "@/lib/services/team/planning-rapide";
import { asForm } from "@/lib/web/action-args";

export type PlanningImportState = {
  status: "idle" | "preview" | "success" | "error";
  message: string | null;
  report: PlanningImport | null;
};

function refus(e: unknown): PlanningImportState {
  const message =
    e instanceof ZodError
      ? (e.issues[0]?.message ?? "Saisie invalide.")
      : e instanceof DomainError || e instanceof PlanningFileError
        ? e.message
        : null;
  if (!message) console.error("[import planning]", e);
  return {
    status: "error",
    message: message ?? "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
    report: null,
  };
}

export async function importPlanningAction(_p: PlanningImportState, f: FormData): Promise<PlanningImportState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size)
    return { status: "error", message: "Choisissez un fichier.", report: null };
  if (file.size > 5 * 1024 * 1024)
    return { status: "error", message: "Fichier trop lourd : 5 Mo au maximum.", report: null };
  const dryRun = f.get("mode") !== "import";
  try {
    const attendus = Number(f.get("attendus") ?? "");
    const r = await importPlanningFile(s.ctx, {
      establishmentId: String(f.get("establishmentId") ?? ""),
      week: String(f.get("week") ?? ""),
      fileName: file.name,
      bytes: await octetsRecus(file),
      dryRun,
      ...(!dryRun && Number.isInteger(attendus) ? { attendus } : {}),
    });
    if (dryRun)
      return {
        status: "preview",
        message: r.total
          ? `Aperçu : ${pluriel(r.total, "shift")} à ajouter. Rien n'est encore enregistré.`
          : "Aucun shift à ajouter avec ce fichier.",
        report: r,
      };
    revalidatePath("/planning");
    return {
      status: "success",
      message: `${pluriel(r.total, "shift ajouté", "shifts ajoutés")} au planning, en brouillon. Personne n'est prévenu avant la publication.`,
      report: r,
    };
  } catch (e) {
    return refus(e);
  }
}

/** « Annuler l'import » : retire les seuls shifts qu'il vient de créer, sauf ceux modifiés depuis. */
export async function undoPlanningImportAction(
  _p: { status: "idle" | "success" | "error"; message: string | null },
  f: FormData,
): Promise<{ status: "idle" | "success" | "error"; message: string | null }> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await undoCopiedShifts(
      s.ctx,
      String(f.get("ids") ?? "")
        .split(",")
        .filter(Boolean)
        .slice(0, 2000),
    );
    revalidatePath("/planning");
    return {
      status: "success",
      message: `Import annulé : ${pluriel(r.retires, "shift retiré", "shifts retirés")}.${r.gardes ? ` ${pluriel(r.gardes, "shift modifié depuis est gardé", "shifts modifiés depuis sont gardés")}.` : ""}`,
    };
  } catch (e) {
    return { status: "error", message: refus(e).message };
  }
}
