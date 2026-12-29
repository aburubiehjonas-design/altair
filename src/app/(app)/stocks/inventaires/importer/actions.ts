"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { InventoryFileError, MAX_INVENTORY_FILE_BYTES, readInventoryFile } from "@/lib/imports/inventory-file";
import {
  InventoryImportError,
  applyInventoryImport,
  previewInventoryImport,
  type ApplyImportInput,
  type ImportPreviewRow,
} from "@/lib/services/purchasing/inventory-import";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { ProductError } from "@/lib/services/purchasing/products-commun";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

export type ImportState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "preview";
      fileName: string;
      columns: Record<string, string | null>;
      headerLine: number | null;
      rows: ImportPreviewRow[];
    };
export type ApplyState = { status: "idle" | "error"; message: string | null };

const fail = (e: unknown): string => {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (
    e instanceof InventoryFileError ||
    e instanceof InventoryImportError ||
    e instanceof StockError ||
    e instanceof ProductError ||
    e instanceof PermissionDeniedError
  )
    return e.message;
  console.error("[import inventaire]", e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
};

export async function previewInventoryImportAction(_p: ImportState, f: FormData): Promise<ImportState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Choisissez un fichier Excel (.xlsx), CSV ou PDF." };
  if (file.size > MAX_INVENTORY_FILE_BYTES)
    return { status: "error", message: "Fichier trop volumineux (5 Mo maximum)." };
  try {
    const parsed = await readInventoryFile(file.name, await octetsRecus(file));
    return {
      status: "preview",
      fileName: file.name,
      columns: parsed.columns,
      headerLine: parsed.headerLine,
      rows: await previewInventoryImport(s.ctx, parsed.rows),
    };
  } catch (e) {
    return { status: "error", message: fail(e) };
  }
}

export async function applyInventoryImportAction(_p: ApplyState, f: FormData): Promise<ApplyState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  let id: string;
  try {
    id = (await applyInventoryImport(s.ctx, JSON.parse(String(f.get("payload") ?? "{}")) as ApplyImportInput)).id;
  } catch (e) {
    return { status: "error", message: e instanceof SyntaxError ? "Sélection invalide." : fail(e) };
  }
  revalidatePath("/stocks", "layout");
  redirect(`/stocks/inventaires/${id}?import=1`);
}
