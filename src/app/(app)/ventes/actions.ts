"use server";
import { salesXlsxToCsv } from "@/lib/imports/sales-xlsx";
import { PriceListError } from "@/lib/imports/price-list";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { SalesError, revertImport } from "@/lib/services/finance/sales";
import {
  autoImportSales,
  deleteImportProfile,
  importWithMapping,
  ImportProfileError,
} from "@/lib/services/finance/sales-import-profiles";
import {
  MAPPING_TARGETS,
  VAT_RATES,
  sniffCsv,
  type MappingTarget,
  type SalesMapping,
} from "@/lib/imports/sales-mapping";
import type { FormState } from "@/components/ui/action-form";
import { MAX_IMPORT_BYTES, type ImportIssue } from "@/lib/imports/sales-csv";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { ServerLinkError, setServerLink } from "@/lib/services/team/server-productivity";
import { pluriel } from "@/lib/format/pluriel";

export type ImportState =
  | { status: "idle" }
  | {
      status: "success";
      rows: number;
      totals: { ht: string; ttc: string; vat: string };
      warnings: ImportIssue[];
      fileName: string;
      format: "v1" | "v2";
      payments: number;
      profile: string | null;
    }
  | { status: "error"; message: string; errors: ImportIssue[]; warnings: ImportIssue[]; mapping?: MappingStep }
  | { status: "mapping"; message: string; errors: ImportIssue[]; warnings: ImportIssue[]; mapping: MappingStep };

export interface MappingStep {
  headers: string[];
  sample: string[][];
  rowCount: number;
  suggestion: SalesMapping;
  fileName: string;
}

/** Association saisie dans le formulaire (champs map_<colonne>, montant, tva_unique). */
function mappingFromForm(form: FormData): SalesMapping {
  const columns: SalesMapping["columns"] = {};
  for (const t of MAPPING_TARGETS) {
    const v = String(form.get(`map_${t.key}`) ?? "").trim();
    if (v) columns[t.key as MappingTarget] = v.slice(0, 200);
  }
  const vat = String(form.get("tva_unique") ?? "");
  return {
    columns,
    amountMode: form.get("montant_mode") === "unit_price" ? "unit_price" : "line_total",
    fixedVatRate: (VAT_RATES as readonly string[]).includes(vat) ? vat : null,
  };
}

export async function importSalesAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const s = await requirePage("sales.import");
  const file = form.get("file");
  const establishmentId = String(form.get("establishmentId") ?? "");
  const rawFormat = String(form.get("format") ?? "auto");
  const format = rawFormat === "v1" || rawFormat === "v2" ? rawFormat : "auto";
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Sélectionnez un fichier Excel ou CSV.", errors: [], warnings: [] };
  if (file.size > MAX_IMPORT_BYTES)
    return { status: "error", message: "Fichier trop volumineux (5 Mo maximum).", errors: [], warnings: [] };
  if (/\.xls$/i.test(file.name))
    return {
      status: "error",
      message: "Ancien format Excel (.xls) : ouvrez le fichier dans Excel et enregistrez-le en .xlsx ou en .csv.",
      errors: [],
      warnings: [],
    };
  if (!/\.(csv|txt|xlsx)$/i.test(file.name))
    return {
      status: "error",
      message: "Format attendu : Excel (.xlsx) ou CSV (.csv).",
      errors: [],
      warnings: [],
    };
  const bytes = Buffer.from(await file.arrayBuffer());
  let content: string;
  if (/\.xlsx$/i.test(file.name)) {
    // v0.650.1 : un classeur Excel est ramené à un CSV puis suit le même chemin qu'un fichier CSV.
    try {
      content = salesXlsxToCsv(bytes);
    } catch (e) {
      if (e instanceof PriceListError) return { status: "error", message: e.message, errors: [], warnings: [] };
      throw e;
    }
  } else {
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      content = new TextDecoder("windows-1252").decode(bytes); // exports Excel français historiques
    }
  }
  try {
    const today = todayParis();
    if (form.get("mapped") === "1") {
      const mapping = mappingFromForm(form);
      const remember = form.get("remember") === "on" ? { name: String(form.get("profile_name") ?? "") } : null;
      const r = await importWithMapping(s.ctx, {
        establishmentId,
        fileName: file.name,
        content,
        today,
        mapping,
        remember,
      });
      if (!r.ok) {
        const sn = sniffCsv(content);
        const step = {
          headers: sn.headers,
          sample: sn.sample,
          rowCount: sn.rowCount,
          suggestion: mapping,
          fileName: file.name,
        };
        return {
          status: "mapping",
          message: `Import refusé : ${pluriel(r.errors.length, "erreur")}. Corrigez l'association ou le fichier ; aucune ligne n'a été enregistrée.`,
          errors: r.errors,
          warnings: r.warnings,
          mapping: step,
        };
      }
      revalidatePath("/", "layout");
      return {
        status: "success",
        rows: r.rows,
        totals: r.totals,
        warnings: r.warnings,
        fileName: file.name,
        format: r.format,
        payments: r.payments,
        profile: r.profile?.name ?? null,
      };
    }
    const r = await autoImportSales(s.ctx, { establishmentId, fileName: file.name, content, today, format });
    if ("needsMapping" in r) {
      return {
        status: "mapping",
        message:
          "Fichier d'un autre format : associez ses colonnes une seule fois. ALTAIR s'en souviendra pour les prochains imports de ce logiciel de caisse.",
        errors: [],
        warnings: [],
        mapping: {
          headers: r.headers,
          sample: r.sample,
          rowCount: r.rowCount,
          suggestion: r.suggestion,
          fileName: file.name,
        },
      };
    }
    if (!r.ok)
      return {
        status: "error",
        message: `Import refusé : ${pluriel(r.errors.length, "erreur")}. Aucune ligne n'a été enregistrée.${r.profile ? ` (profil « ${r.profile.name} »)` : ""}`,
        errors: r.errors,
        warnings: r.warnings,
      };
    revalidatePath("/", "layout");
    return {
      status: "success",
      rows: r.rows,
      totals: r.totals,
      warnings: r.warnings,
      fileName: file.name,
      format: r.format,
      payments: r.payments,
      profile: r.profile?.name ?? null,
    };
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message, errors: [], warnings: [] };
    console.error("[ventes] import", e);
    return {
      status: "error",
      message: "Erreur technique pendant l'import. Aucune ligne n'a été enregistrée.",
      errors: [],
      warnings: [],
    };
  }
}

export async function revertImportAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("sales.import");
  try {
    const r = await revertImport(s.ctx, String(f.get("id") ?? ""), String(f.get("reason") ?? ""));
    revalidatePath("/", "layout");
    return {
      status: "success",
      message: `Import annulé : ${pluriel(r.removed.toLocaleString("fr-FR"), "ligne retirée")} d'ALTAIR.`,
    };
  } catch (e) {
    if (e instanceof SalesError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[ventes] annulation", e);
    return { status: "error", message: "Erreur technique : rien n'a été annulé." };
  }
}

export async function deleteImportProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await requirePage("sales.import");
  try {
    await deleteImportProfile(s.ctx, String(form.get("id") ?? ""));
    revalidatePath("/ventes");
    return {
      status: "success",
      message: "Profil supprimé : le prochain fichier de ce format demandera à nouveau l'association des colonnes.",
    };
  } catch (e) {
    if (e instanceof ImportProfileError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    throw e;
  }
}

/** Association d'un nom de serveur de caisse à un salarié (FIN-SALES-010). Valeurs : id salarié, « aucun » ou « auto ». */
export async function setServerLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const raw = String(form.get("employeeId") ?? "auto");
  const employeeId = raw === "auto" ? "auto" : raw === "aucun" ? null : raw;
  try {
    await setServerLink(s.ctx, {
      establishmentId: String(form.get("establishmentId") ?? ""),
      serverLabel: String(form.get("serverLabel") ?? ""),
      employeeId,
    });
    revalidatePath("/ventes/serveurs");
    return {
      status: "success",
      message:
        employeeId === "auto"
          ? "Association automatique rétablie."
          : employeeId === null
            ? "Noté : ce nom de caisse n'est pas un salarié."
            : "Association enregistrée.",
    };
  } catch (e) {
    if (e instanceof ServerLinkError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    throw e;
  }
}
