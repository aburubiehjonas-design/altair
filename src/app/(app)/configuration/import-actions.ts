"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  AutofillError,
  createMenuFromSales,
  createSuppliersFromPennylane,
  importEmployeesFile,
  importSuppliersFile,
} from "@/lib/services/account/setup-autofill";
import { SetupFileError } from "@/lib/imports/setup-files";
import { StockError } from "@/lib/services/purchasing/stock";
import { PurchaseError } from "@/lib/services/purchasing/purchases";
import { SalesRecipeError } from "@/lib/services/purchasing/sales-recipes";
import type { FormState } from "@/components/ui/action-form";
import type { ImportState } from "./import-form";
import { pluriel } from "@/lib/format/pluriel";

function message(e: unknown): string {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (
    e instanceof AutofillError ||
    e instanceof SetupFileError ||
    e instanceof StockError ||
    e instanceof PurchaseError ||
    e instanceof SalesRecipeError ||
    e instanceof PermissionDeniedError
  )
    return e.message;
  console.error("[configuration]", e);
  return "Erreur technique : rien n'a été enregistré.";
}

async function readFile(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) throw new AutofillError("Choisissez un fichier.");
  if (file.size > 5 * 1024 * 1024) throw new AutofillError("Fichier trop volumineux (5 Mo maximum).");
  return { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

function done(r: Awaited<ReturnType<typeof importEmployeesFile>>, what: string): ImportState {
  if (r.dryRun) {
    const n = r.lines.filter((l) => l.status === "new").length,
      err = r.lines.filter((l) => l.status === "error").length;
    return {
      status: "preview",
      report: r,
      message: err
        ? `${pluriel(err, "ligne")} en erreur à corriger dans le fichier ; rien n'a été créé.`
        : `Aperçu : ${n} ${what} à créer. Rien n'est encore enregistré.`,
    };
  }
  return { status: "success", report: { ...r, dryRun: false }, message: `${r.created} ${pluriel(what, "créé")}.` };
}

export async function importEmployeesAction(_p: ImportState, f: FormData): Promise<ImportState> {
  const s = await requirePage("team.manage");
  try {
    const r = await importEmployeesFile(s.ctx, {
      ...(await readFile(f)),
      establishmentId: String(f.get("establishmentId") ?? ""),
      defaultTeam: String(f.get("team") ?? ""),
      dryRun: f.get("mode") !== "import",
    });
    if (!r.dryRun) {
      revalidatePath("/configuration");
      revalidatePath("/equipe");
    }
    return done(r, "salarié(s)");
  } catch (e) {
    return { status: "error", message: message(e) };
  }
}

export async function importSuppliersAction(_p: ImportState, f: FormData): Promise<ImportState> {
  const s = await requirePage("purchases.manage");
  try {
    const r = await importSuppliersFile(s.ctx, { ...(await readFile(f)), dryRun: f.get("mode") !== "import" });
    if (!r.dryRun) {
      revalidatePath("/configuration");
      revalidatePath("/fournisseurs");
    }
    return done(r, "fournisseur(s)");
  } catch (e) {
    return { status: "error", message: message(e) };
  }
}

export async function menuFromSalesAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("recipes.manage");
  try {
    const picks = f
      .getAll("key")
      .map(String)
      .map((key) => ({ key, course: String(f.get(`course:${key}`) ?? "") }));
    const r = await createMenuFromSales(s.ctx, picks);
    revalidatePath("/configuration", "layout");
    revalidatePath("/menus", "layout");
    return {
      status: "success",
      message: `${pluriel(r.created.length, "fiche créée")} et reliée(s) aux ventes. Ajoutez les ingrédients pour connaître leur coût matière.`,
    };
  } catch (e) {
    return { status: "error", message: message(e) };
  }
}

export async function suppliersFromPennylaneAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  try {
    const r = await createSuppliersFromPennylane(s.ctx, f.getAll("key").map(String));
    revalidatePath("/configuration", "layout");
    revalidatePath("/fournisseurs");
    return { status: "success", message: `${pluriel(r.created.length, "fournisseur créé")} depuis Pennylane.` };
  } catch (e) {
    return { status: "error", message: message(e) };
  }
}
