"use server";
import { deMois } from "@/lib/home/dates";
import { salesXlsxToCsv } from "@/lib/imports/sales-xlsx";
import { PriceListError, readXlsxSheets } from "@/lib/imports/price-list";
import { isCashpadSynthese, readCashpadSynthese } from "@/lib/imports/cashpad-synthese";
import { importSalesHistory, type HistoryImportResult } from "@/lib/services/finance/sales-history";
import { revalidatePath } from "next/cache";
import { DomainError, isMalformedId } from "@/lib/errors";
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
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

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
  | { status: "history"; message: string; fileName: string; establishmentId: string }
  | { status: "error"; message: string; errors: ImportIssue[]; warnings: ImportIssue[]; mapping?: MappingStep }
  | {
      status: "mapping";
      message: string;
      errors: ImportIssue[];
      warnings: ImportIssue[];
      mapping: MappingStep;
      /** Posé par la page : l'envoi n'est pas parti, l'association reste à l'écran. */
      coupe?: true;
    };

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

const monthLabel = (m: string) =>
  new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${m}T00:00:00Z`),
  );
function historyMessage(r: HistoryImportResult): string {
  return `Export Cashpad reconnu (${r.reports.join(", ")}) : ${pluriel(r.months, "mois", "mois")} ${r.months > 1 ? "enregistrés" : "enregistré"} dans l'historique mensuel, ${deMois(monthLabel(r.firstMonth))} à ${monthLabel(r.lastMonth)} (montants ${r.basis}). Ce sont des totaux par mois : ils servent aux comparaisons et ne sont jamais ajoutés aux ventes.`;
}

export async function importSalesAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  form = asForm(form);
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
  const bytes = Buffer.from(await octetsRecus(file));
  let content: string;
  if (/\.xlsx$/i.test(file.name)) {
    // v0.657.0 : un export « Synthèse » Cashpad (totaux par mois) va dans l'historique mensuel, jamais dans les ventes.
    // Sinon le classeur est ramené à un CSV et suit le même chemin qu'un fichier CSV.
    try {
      const sheets = readXlsxSheets(bytes, { typed: true });
      if (isCashpadSynthese(sheets)) {
        const r = await importSalesHistory(s.ctx, {
          establishmentId,
          fileName: file.name,
          data: readCashpadSynthese(sheets),
        });
        revalidatePath("/ventes", "layout");
        return { status: "history", fileName: file.name, establishmentId, message: historyMessage(r) };
      }
      content = salesXlsxToCsv(bytes);
    } catch (e) {
      if (e instanceof PriceListError || e instanceof DomainError)
        return { status: "error", message: e.message, errors: [], warnings: [] };
      console.error("[ventes] import Excel", e);
      return {
        status: "error",
        message: "Erreur technique pendant la lecture du fichier Excel. Rien n'a été enregistré.",
        errors: [],
        warnings: [],
      };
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
  f = asForm(f);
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
    return { status: "error", message: "Erreur technique : rien n'a été annulé. Réessayez dans un instant." };
  }
}

export async function deleteImportProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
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
    if (isMalformedId(e)) return { status: "error", message: "Profil introuvable." };
    throw e;
  }
}

/** Association d'un nom de serveur de caisse à un salarié (FIN-SALES-010). Valeurs : id salarié, « aucun » ou « auto ». */
export async function setServerLinkAction(_prev: FormState, form: FormData): Promise<FormState> {
  form = asForm(form);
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
