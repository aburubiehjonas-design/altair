"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MAX_PRICE_LIST_BYTES, PriceListError, extractPriceRows, readTable } from "@/lib/imports/price-list";
import { PriceImportError, applyPriceList, createItemsFromPriceList, previewPriceList, priceListThreshold, type PreviewStatus } from "@/lib/services/price-import";
import { fmtThreshold } from "@/lib/finance";

export type PreviewRow = {
  line: number; ref: string | null; name: string | null; rawPrice: string;
  itemId: string | null; itemName: string | null; unit: string | null; matchedBy: "ref" | "name" | null;
  newPrice: string | null; filePrice: string | null; oldPrice: string | null; variation: string | null; status: PreviewStatus;
  proposal: { name: string; family: string | null; category: string; unit: string; priceHt: string } | null;
};
export type PriceImportState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "preview"; fileName: string; effectiveDate: string; basis: "unit" | "pack"; columns: { ref: string | null; name: string | null; price: string }; headerLine: number; rows: PreviewRow[] };
export type ApplyState = { status: "idle" | "success" | "error"; message: string | null };

const fail = (e: unknown, scope: string): string => {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof PriceListError || e instanceof PriceImportError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[${scope}]`, e);
  return "Erreur technique : rien n'a été enregistré.";
};

export async function previewPriceListAction(_p: PriceImportState, f: FormData): Promise<PriceImportState> {
  const s = await requirePage("stock.manage");
  const supplierId = String(f.get("supplierId") ?? "");
  const file = f.get("file");
  const basis = f.get("basis") === "pack" ? "pack" : "unit";
  const effectiveDate = String(f.get("effectiveDate") ?? "");
  if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Sélectionnez un fichier Excel (.xlsx) ou CSV." };
  if (file.size > MAX_PRICE_LIST_BYTES) return { status: "error", message: "Fichier trop volumineux (5 Mo maximum)." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return { status: "error", message: "Date d'application invalide." };
  try {
    const list = extractPriceRows(readTable(file.name, new Uint8Array(await file.arrayBuffer())));
    const lines = await previewPriceList(s.ctx, supplierId, list.rows, basis);
    return {
      status: "preview", fileName: file.name, effectiveDate, basis, columns: list.columns, headerLine: list.headerLine,
      rows: lines.map((l) => ({
        line: l.line, ref: l.ref, name: l.name, rawPrice: l.rawPrice, itemId: l.item?.id ?? null, itemName: l.item?.name ?? null, unit: l.item?.unit ?? null,
        matchedBy: l.matchedBy, newPrice: l.newPrice, filePrice: l.filePrice, oldPrice: l.oldPrice, variation: l.variation?.toString() ?? null, status: l.status, proposal: l.proposal,
      })),
    };
  } catch (e) { return { status: "error", message: fail(e, "tarifs") }; }
}

export async function applyPriceListAction(_p: ApplyState, f: FormData): Promise<ApplyState> {
  const s = await requirePage("stock.manage");
  const supplierId = String(f.get("supplierId") ?? "");
  try {
    const lines = JSON.parse(String(f.get("lines") ?? "[]")) as { itemId: string; priceHt: string; ref: string | null; offerPriceHt?: string | null }[];
    const basis = f.get("basis") === "pack" ? "pack" : "unit";
    // Produits absents d'ALTAIR cochés à l'aperçu : créés d'abord, puis leurs prix appliqués avec les autres (v0.207).
    const toCreate = JSON.parse(String(f.get("create") ?? "[]")) as { name: string; unit: string; ref: string | null; priceHt: string }[];
    const made = toCreate.length ? await createItemsFromPriceList(s.ctx, supplierId, toCreate) : { created: 0, lines: [] };
    const known = new Set(lines.map((l) => l.itemId));
    for (const l of made.lines) if (!known.has(l.itemId)) lines.push(l);
    const r = await applyPriceList(s.ctx, supplierId, { fileName: String(f.get("fileName") ?? ""), effectiveDate: String(f.get("effectiveDate") ?? ""), basis, lines });
    const threshold = fmtThreshold(await priceListThreshold(s.ctx));
    revalidatePath("/", "layout");
    return { status: "success", message: `${made.created ? `${made.created} produit${made.created > 1 ? "s" : ""} créé${made.created > 1 ? "s" : ""} · ` : ""}${r.applied} prix mis à jour${r.strongIncreases ? `, dont ${r.strongIncreases} hausse(s) de plus de ${threshold} %` : ""}. Les fiches techniques sont recalculées au nouveau prix et les offres du fournisseur mises à jour.` };
  } catch (e) { return { status: "error", message: e instanceof SyntaxError ? "Sélection invalide." : fail(e, "tarifs") }; }
}
