"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { AutofillError, importEmployeesFile } from "@/lib/services/account/setup-autofill";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { SetupFileError } from "@/lib/imports/setup-files";
import type { ImportState } from "./import-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

function message(e: unknown): string {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof AutofillError || e instanceof SetupFileError || e instanceof PermissionDeniedError) return e.message;
  console.error("[import équipe]", e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
}

async function readFile(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) throw new AutofillError("Choisissez un fichier.");
  if (file.size > 5 * 1024 * 1024) throw new AutofillError("Fichier trop volumineux (5 Mo maximum).");
  return { fileName: file.name, bytes: await octetsRecus(file) };
}

function done(r: Awaited<ReturnType<typeof importEmployeesFile>>): ImportState {
  if (r.dryRun) {
    const n = r.lines.filter((l) => l.status === "new").length,
      err = r.lines.filter((l) => l.status === "error").length,
      doutes = r.lines.filter((l) => l.status === "new" && l.message?.includes("À vérifier")).length;
    return {
      status: "preview",
      report: r,
      message: err
        ? `${pluriel(err, "ligne")} en erreur à corriger dans le fichier ; rien n'a été créé.`
        : `Aperçu : ${pluriel(n, "salarié")} à créer${doutes ? `, dont ${doutes} à vérifier` : ""}. Rien n'est encore enregistré.`,
    };
  }
  return { status: "success", report: { ...r, dryRun: false }, message: `${pluriel(r.created, "salarié créé")}.` };
}

export async function importEmployeesAction(_p: ImportState, f: FormData): Promise<ImportState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await importEmployeesFile(s.ctx, {
      ...(await readFile(f)),
      establishmentId: String(f.get("establishmentId") ?? ""),
      defaultTeam: String(f.get("team") ?? ""),
      dryRun: f.get("mode") !== "import",
    });
    if (!r.dryRun) {
      revalidatePath("/equipe");
    }
    return done(r);
  } catch (e) {
    return { status: "error", message: message(e) };
  }
}
