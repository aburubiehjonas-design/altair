"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { SalesError, importSalesFile, revertImport } from "@/lib/services/sales";
import type { FormState } from "@/components/ui/action-form";
import { MAX_IMPORT_BYTES, type ImportIssue } from "@/lib/imports/sales-csv";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";

export type ImportState =
  | { status: "idle" }
  | { status: "success"; rows: number; totals: { ht: string; ttc: string; vat: string }; warnings: ImportIssue[]; fileName: string; format: "v1" | "v2"; payments: number }
  | { status: "error"; message: string; errors: ImportIssue[]; warnings: ImportIssue[] };

export async function importSalesAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const s = await requirePage("sales.import");
  const file = form.get("file");
  const establishmentId = String(form.get("establishmentId") ?? "");
  const rawFormat = String(form.get("format") ?? "auto");
  const format = rawFormat === "v1" || rawFormat === "v2" ? rawFormat : "auto";
  if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Sélectionnez un fichier CSV.", errors: [], warnings: [] };
  if (file.size > MAX_IMPORT_BYTES) return { status: "error", message: "Fichier trop volumineux (5 Mo maximum).", errors: [], warnings: [] };
  if (!/\.(csv|txt)$/i.test(file.name)) return { status: "error", message: "Format attendu : .csv (depuis Excel : « Enregistrer sous… CSV UTF-8 »).", errors: [], warnings: [] };
  const bytes = Buffer.from(await file.arrayBuffer());
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    content = new TextDecoder("windows-1252").decode(bytes); // exports Excel français historiques
  }
  try {
    const r = await importSalesFile(s.ctx, { establishmentId, fileName: file.name, content, today: todayParis(), format });
    if (!r.ok) return { status: "error", message: `Import refusé : ${r.errors.length} erreur(s). Aucune ligne n'a été enregistrée.`, errors: r.errors, warnings: r.warnings };
    revalidatePath("/", "layout");
    return { status: "success", rows: r.rows, totals: r.totals, warnings: r.warnings, fileName: file.name, format: r.format, payments: r.payments };
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message, errors: [], warnings: [] };
    console.error("[ventes] import", e);
    return { status: "error", message: "Erreur technique pendant l'import. Aucune ligne n'a été enregistrée.", errors: [], warnings: [] };
  }
}

export async function revertImportAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("sales.import");
  try {
    const r = await revertImport(s.ctx, String(f.get("id") ?? ""), String(f.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return { status: "success", message: `Import annulé : ${r.removed.toLocaleString("fr-FR")} ligne(s) retirée(s) d'ALTAIR.` };
  } catch (e) {
    if (e instanceof SalesError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[ventes] annulation", e);
    return { status: "error", message: "Erreur technique : rien n'a été annulé." };
  }
}
