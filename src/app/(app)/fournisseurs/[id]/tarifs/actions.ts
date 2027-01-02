"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requestMeta, requirePage } from "@/lib/auth/session";
import {
  MAX_PRICE_LIST_BYTES,
  PriceListError,
  notPurchasePrice,
  readPriceFile,
  type PriceList,
} from "@/lib/imports/price-list";
import {
  importPriceList,
  previewPriceList,
  priceListThreshold,
  type PreviewLine,
  type PreviewStatus,
} from "@/lib/services/purchasing/price-import";
import { PRODUCT_VAT_OPTIONS, vatOptionValue } from "@/lib/purchasing/product-vat";
import { priceImportMessage } from "@/lib/purchasing/price-import-message";
import { fmtThreshold } from "@/lib/finance";
import { BASE_ACHATS_ACTIVE, isCentralPurchasing } from "@/lib/purchasing/central";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { applyCatalogPriceList, previewCatalogPriceList } from "@/lib/services/platform/platform-price-list";
import { priceCount, priceRowsFromText, recognizeSupplier } from "@/lib/imports/price-list-text";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { OcrError, ocrBestOfAll, photoTurn, type OcrMime } from "@/lib/ocr/tesseract";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { asForm } from "@/lib/web/action-args";

/** Photo ou PDF de mercuriale (audit ACHATS-001) : lu sur le serveur par l'OCR locale, sans service payant. */
const SCAN_MIME: Record<string, OcrMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};
const scanMime = (file: File): OcrMime | null => {
  if (Object.values(SCAN_MIME).includes(file.type as OcrMime)) return file.type as OcrMime;
  return SCAN_MIME[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
};

export type PreviewRow = {
  line: number;
  ref: string | null;
  name: string | null;
  rawPrice: string;
  /** Unité écrite dans le fichier, telle quelle. */
  fileUnit: string | null;
  /** « Fruits, ligne 2 » quand le fichier a plusieurs feuilles. */
  place: string | null;
  itemId: string | null;
  itemName: string | null;
  unit: string | null;
  packSize: string | null;
  /** Contenu du colis retenu, s'il vient du fichier et non de la fiche. */
  filePack: string | null;
  matchedBy: "ref" | "name" | null;
  newPrice: string | null;
  filePrice: string | null;
  oldPrice: string | null;
  variation: string | null;
  status: PreviewStatus;
  proposal: { name: string; family: string | null; category: string; unit: string; priceHt: string } | null;
  /** TVA après l'import, d'où elle vient et celle de la fiche (« » : à choisir). */
  vat: { rate: string; before: string; from: NonNullable<PreviewLine["vat"]>["from"] } | null;
};
export type PriceImportState =
  | { status: "idle" }
  /** `turn` : photo prise de travers, à redresser d'autant de degrés avant de la relire. */
  | { status: "error"; message: string; turn?: 90 | 180 | 270; readText?: string }
  | {
      status: "preview";
      /** Photo ou PDF : texte déjà lu. L'écran le renvoie avec le même fichier, qui n'est pas relu (C10-157). */
      readText?: string;
      supplierId: string;
      supplierName: string | null;
      fileName: string;
      effectiveDate: string;
      basis: "unit" | "pack";
      accounts: string[];
      columns: { ref: string | null; name: string | null; price: string };
      headerLine: number;
      /** Feuilles lues, quand il y en a plusieurs. */
      sheets: string[];
      /** Photo ou PDF à plusieurs prix par ligne (OPS-18) : colonnes vues et colonne lue. */
      priceColumns: { count: number; chosen: number } | null;
      /** La colonne lue est un prix TTC ou un prix public : à dire avant d'enregistrer un prix d'achat HT. */
      notHt: boolean;
      rows: PreviewRow[];
      /** Taux proposés dans la colonne TVA. */
      vatOptions: { value: string; label: string }[];
    };
export type ApplyState = { status: "idle" | "success" | "error"; message: string | null };

/** Établissements cochés pour une mercuriale de la Base Achats (v0.302) ; aucun = tous, au prix de la base. */
const accountsOf = (f: FormData) => [
  ...new Set(
    f
      .getAll("account")
      .map(String)
      .filter((x) => /^[0-9a-f-]{36}$/i.test(x)),
  ),
];

/** Texte rendu à l'écran puis repris au plus : un tarif de trois pages en compte quelques dizaines de milliers de signes. */
const MAX_READ_TEXT = 200_000;
/** Texte d'une photo ou d'un PDF : celui de la lecture précédente du même fichier, sinon une lecture complète (plusieurs secondes). */
async function scanText(f: FormData, file: File, mime: OcrMime): Promise<string> {
  // Un formulaire envoie ses retours à la ligne en CR LF.
  const known = String(f.get("readText") ?? "").replace(/\r\n/g, "\n");
  return known && known.length <= MAX_READ_TEXT ? known : ocrBestOfAll(await octetsRecus(file), mime, priceCount);
}

const fail = (e: unknown, scope: string): string => {
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof PlatformAccessError) return "Réservé à l'administration ALTAIR.";
  if (e instanceof DomainError || e instanceof OcrError) return e.message;
  console.error(`[${scope}]`, e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
};

export async function previewPriceListAction(_p: PriceImportState, f: FormData): Promise<PriceImportState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  let supplierId = String(f.get("supplierId") ?? "");
  let supplierName: string | null = null;
  const file = f.get("file");
  const basis = f.get("basis") === "pack" ? "pack" : "unit";
  const effectiveDate = String(f.get("effectiveDate") ?? "");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Choisissez une photo, un PDF ou un fichier Excel." };
  const mime = scanMime(file);
  // Une photo est réduite dans le navigateur avant l'envoi (2 000 px) : 5 Mo suffisent.
  if (file.size > MAX_PRICE_LIST_BYTES) return { status: "error", message: "Fichier trop volumineux (5 Mo maximum)." };
  if (!isCalendarDay(effectiveDate))
    return { status: "error", message: "Date d'application incomplète : choisissez le jour, le mois et l'année." };
  try {
    const text = mime ? await scanText(f, file, mime) : null;
    const readText = text && text.length <= MAX_READ_TEXT ? { readText: text } : {};
    const table = mime ? null : readPriceFile(file.name, await octetsRecus(file));
    const col = Number(f.get("priceColumn") ?? 0);
    let list: PriceList;
    try {
      list =
        text !== null
          ? priceRowsFromText(text, Number.isInteger(col) && col >= 1 && col <= 6 ? col : undefined)
          : table!.list();
    } catch (e) {
      // Rien de lisible sur une photo : elle est peut-être couchée ou à l'envers. L'écran la redresse et la relit une fois.
      const turn = e instanceof PriceListError && mime ? await photoTurn(await octetsRecus(file), mime) : null;
      if (turn) return { status: "error", message: fail(e, "tarifs"), turn };
      throw e;
    }
    // Mercuriales › Importer : sans fournisseur choisi, il est reconnu par son nom dans le nom du fichier ou dans le document.
    if (!supplierId && !f.get("baseSupplierId")) {
      const found = recognizeSupplier(
        (await listSuppliers(s.ctx)).map((x) => ({ id: x.id, name: x.name })),
        file.name,
        text ?? table!.text,
      );
      if (!found)
        return { status: "error", message: "Fournisseur non reconnu : choisissez-le dans la liste.", ...readText };
      supplierId = found.id;
      supplierName = found.name;
    }
    // Fournisseur de la Base Achats (v0.238) : l'aperçu se fait sur les prix de la base, partagés avec tous les restaurants.
    const baseId = String(f.get("baseSupplierId") ?? "");
    if (baseId && (!BASE_ACHATS_ACTIVE || !isCentralPurchasing(s.user)))
      return { status: "error", message: "Réservé à l'administration ALTAIR." };
    const lines = baseId
      ? await previewCatalogPriceList(
          s.user.id,
          baseId,
          list.rows,
          basis,
          await priceListThreshold(s.ctx),
          undefined,
          accountsOf(f),
        )
      : await previewPriceList(s.ctx, supplierId, list.rows, basis);
    const places = new Map(list.rows.map((r) => [r.line, r.place]));
    return {
      status: "preview",
      ...readText,
      supplierId,
      supplierName,
      fileName: file.name,
      effectiveDate,
      basis,
      accounts: baseId ? accountsOf(f) : [],
      columns: list.columns,
      headerLine: list.headerLine,
      sheets: list.sheets ?? [],
      priceColumns: list.priceColumns ?? null,
      notHt: notPurchasePrice(list.columns.price),
      vatOptions: PRODUCT_VAT_OPTIONS,
      rows: lines.map((l) => ({
        line: l.line,
        place: places.get(l.line) ?? null,
        ref: l.ref,
        name: l.name,
        rawPrice: l.rawPrice,
        fileUnit: l.fileUnit,
        itemId: l.item?.id ?? null,
        itemName: l.item?.name ?? null,
        unit: l.item?.unit ?? null,
        packSize: l.item?.packSize ?? null,
        filePack: l.filePack ?? null,
        matchedBy: l.matchedBy,
        newPrice: l.newPrice,
        filePrice: l.filePrice,
        oldPrice: l.oldPrice,
        variation: l.variation?.toString() ?? null,
        status: l.status,
        proposal: l.proposal,
        vat: l.vat
          ? { rate: vatOptionValue(l.vat.rate), before: vatOptionValue(l.vat.before), from: l.vat.from }
          : null,
      })),
    };
  } catch (e) {
    return { status: "error", message: fail(e, "tarifs") };
  }
}

export async function applyPriceListAction(_p: ApplyState, f: FormData): Promise<ApplyState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<ApplyState> => {
    const supplierId = String(f.get("supplierId") ?? "");
    try {
      const lines = JSON.parse(String(f.get("lines") ?? "[]")) as {
        itemId: string;
        priceHt: string;
        ref: string | null;
        unit?: string | null;
        packSize?: string | null;
        offerPriceHt?: string | null;
        offerPackSize?: string | null;
        vatRate?: string | null;
      }[];
      const basis = f.get("basis") === "pack" ? "pack" : "unit";
      // Produits absents d'ALTAIR cochés à l'aperçu : créés d'abord, puis leurs prix appliqués avec les autres (v0.206).
      const toCreate = JSON.parse(String(f.get("create") ?? "[]")) as {
        name: string;
        unit: string;
        ref: string | null;
        priceHt: string;
        vatRate?: string | null;
      }[];
      const baseId = String(f.get("baseSupplierId") ?? "");
      if (baseId) {
        if (!BASE_ACHATS_ACTIVE || !isCentralPurchasing(s.user))
          return { status: "error", message: "Réservé à l'administration ALTAIR." };
        const r = await applyCatalogPriceList(
          s.user.id,
          baseId,
          {
            fileName: String(f.get("fileName") ?? ""),
            effectiveDate: String(f.get("effectiveDate") ?? ""),
            basis,
            lines,
            create: toCreate as never,
            organizationIds: accountsOf(f),
          },
          { ip: (await requestMeta()).ip },
        );
        revalidatePath("/", "layout");
        const n = (v: number, one: string, many: string) => `${v} ${v > 1 ? many : one}`;
        const who = accountsOf(f).length
          ? ` (${accountsOf(f).length} établissement${accountsOf(f).length > 1 ? "s" : ""} coché${accountsOf(f).length > 1 ? "s" : ""} seulement)`
          : "";
        return {
          status: "success",
          message: `Base Achats à jour${who} : ${n(r.updated, "prix modifié", "prix modifiés")}, ${n(r.unchanged, "inchangé", "inchangés")}, ${n(r.pricesCreated, "nouveau prix", "nouveaux prix")}${r.productsCreated ? `, ${n(r.productsCreated, "produit créé", "produits créés")}` : ""}. Restaurants : ${r.restaurantsUpdated} prix mis à jour, ${pluriel(r.restaurantsAdded, "ajout")}. Aucun doublon : même référence ou même désignation = même produit.`,
        };
      }
      const r = await importPriceList(s.ctx, supplierId, {
        fileName: String(f.get("fileName") ?? ""),
        effectiveDate: String(f.get("effectiveDate") ?? ""),
        basis,
        lines,
        create: toCreate,
      });
      const threshold = fmtThreshold(await priceListThreshold(s.ctx));
      revalidatePath("/", "layout");
      return { status: "success", message: priceImportMessage(r, threshold) };
    } catch (e) {
      return { status: "error", message: e instanceof SyntaxError ? "Sélection invalide." : fail(e, "tarifs") };
    }
  });
}
