/**
 * Paquet « Mes fournisseurs ALTAIR » (v0.517, demande du porteur du 16/12/2026 : « exporter les fournisseurs ou le planning
 * fournisseurs, au cas où un autre établissement du groupe ouvre un nouveau restaurant : il a les mêmes fournisseurs, il aura
 * juste à exporter et importer sur son établissement, bien sûr changer le numéro de client », « avec logo aussi et images »).
 *
 * Un fichier .zip :
 * - `altair-fournisseurs.json` : la copie fidèle relue à l'import (fiches, planning, franco, frais, catégories, produits, prix) ;
 * - `fournisseurs.xlsx` et `mercuriale.xlsx` : les mêmes données lisibles dans Excel ;
 * - `logos/` (logo de chaque fournisseur) et `categories/` (images des catégories de produits).
 * Les numéros client ne sont jamais exportés : chaque établissement a le sien, saisi à l'import.
 * Les photos des produits ne sont pas dans le fichier : ALTAIR les retrouve d'après le nom du produit, dans tout compte.
 *
 * Fonctions pures (aucune base) : écriture et lecture contrôlée du paquet. Montants : chaînes décimales, jamais de flottant.
 */
import { strFromU8, strToU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { zipHorsDuFil } from "@/lib/files/zip-hors-du-fil";
import { z } from "zod";
import { D } from "@/lib/finance";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { WEEKDAYS } from "./order-day";
import { isCalendarDay } from "@/lib/format/date-heure";

export const PACKAGE_FORMAT = "altair-fournisseurs";
export const PACKAGE_VERSION = 1;
export const PACKAGE_JSON = "altair-fournisseurs.json";
/** Taille maximale d'un paquet déposé (limite des envois du site : 5 Mo). */
export const PACKAGE_MAX_BYTES = 4_900_000;
const MAX_ENTRY_BYTES = 8_000_000;

export class SupplierPackageError extends Error {}

const dec = (scale: number) => z.string().regex(new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`));
const txt = (max: number) => z.string().max(max).nullable();
const image = z
  .string()
  .regex(/^(logos|categories)\/[a-z0-9-]{1,80}\.(png|jpg|webp)$/)
  .nullable();

const supplierSchema = z.object({
  key: z.string().min(1).max(20),
  name: z.string().trim().min(2).max(120),
  siret: z
    .string()
    .regex(/^\d{14}$/)
    .nullable(),
  vatNumber: txt(20),
  contactName: txt(120),
  email: txt(200),
  orderEmail: txt(1000),
  family: txt(60),
  orderNote: txt(300),
  phone: txt(30),
  addressLine: txt(200),
  postalCode: txt(10),
  city: txt(80),
  notes: txt(2000),
  paymentTermsDays: z.number().int().min(0).max(365).nullable(),
  defaultCategory: z.string().max(40),
  minOrderHt: dec(4).nullable(),
  minOrderQuantity: dec(4).nullable(),
  minOrderUnit: z.enum(["bouteille", "L"]).nullable(),
  orderCutoff: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  leadTimeDays: z.number().int().min(0).max(60).nullable(),
  deliveryDays: z.array(z.number().int().min(1).max(7)).max(7),
  deliveryFeeMode: z.enum(["none", "fixed", "tiers", "percent"]),
  deliveryFeeFixed: dec(4).nullable(),
  deliveryFeePercent: dec(4).nullable(),
  deliveryFeeTiers: z
    .array(z.object({ from: dec(4), fee: dec(4) }))
    .max(20)
    .refine((t) => t.every((x, i) => !i || new D(x.from).gt(t[i - 1]!.from)), "Paliers dans le désordre")
    .nullable(),
  paymentNoticeEnabled: z.boolean(),
  logo: image,
});
const itemSchema = z.object({
  key: z.string().min(1).max(20),
  name: z.string().trim().min(1).max(200),
  unit: z.string().max(20),
  category: z.string().max(40),
  family: txt(80),
  storageZone: txt(80),
  packLabel: txt(60),
  packSize: dec(4).nullable(),
  netQuantity: dec(4).nullable(),
  netUnit: z.enum(["L", "cl", "ml", "kg", "g"]).nullable(),
  vatRate: z
    .string()
    .regex(/^0(\.\d{1,4})?$/)
    .nullable(),
  barcode: txt(40),
  allergens: z.array(z.string().max(40)).max(30),
  allergenTraces: z.array(z.string().max(40)).max(30),
  openedShelfLifeDays: z.number().int().min(1).max(60).nullable(),
  thawedShelfLifeDays: z.number().int().min(1).max(60).nullable(),
  defaultSupplierKey: z.string().max(20).nullable(),
  supplierRef: txt(60),
});
const offerSchema = z.object({
  supplierKey: z.string().max(20),
  itemKey: z.string().max(20),
  supplierRef: txt(60),
  label: txt(120),
  priceHt: dec(6),
  contentQuantity: dec(4),
  contentUnit: z.string().max(20),
  priceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.")
    .nullable(),
  hidden: z.boolean(),
  packLabel: txt(60),
  orderPackSize: dec(4).nullable(),
});
const familySchema = z.object({
  family: z.string().trim().min(1).max(80),
  position: z.number().int().min(0).max(1000).nullable(),
  icon: txt(60),
  image,
});
export const packageSchema = z.object({
  format: z.literal(PACKAGE_FORMAT),
  version: z.literal(PACKAGE_VERSION),
  exportedAt: z.string().max(40),
  suppliers: z.array(supplierSchema).max(1000),
  items: z.array(itemSchema).max(20_000),
  offers: z.array(offerSchema).max(40_000),
  families: z.array(familySchema).max(200),
});
export type SupplierPackageData = z.infer<typeof packageSchema>;
export type PackageSupplier = SupplierPackageData["suppliers"][number];
export type PackageItem = SupplierPackageData["items"][number];
export type PackageOffer = SupplierPackageData["offers"][number];
export type PackageFamily = SupplierPackageData["families"][number];

/** Paquet lu : données contrôlées et images (chemin dans le zip → octets). */
export interface SupplierPackage {
  data: SupplierPackageData;
  images: Map<string, Uint8Array>;
}

const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export type ImageMime = keyof typeof MIME_EXT;
export const imageExt = (mime: string) => MIME_EXT[mime as ImageMime] ?? null;

export const slugName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "x";

const frNum = (v: string | null) =>
  v === null
    ? null
    : v
        .replace(/(\.\d*?)0+$/, "$1")
        .replace(/\.$/, "")
        .replace(".", ",");
const daysText = (days: number[]) =>
  !days.length || days.length === 7
    ? "Tous les jours"
    : WEEKDAYS.filter((d) => days.includes(d.n))
        .map((d) => d.label)
        .join(", ");
const francoText = (s: PackageSupplier) =>
  s.minOrderQuantity && s.minOrderUnit
    ? `${frNum(s.minOrderQuantity)} ${s.minOrderUnit === "L" ? "litres" : "bouteilles"}`
    : s.minOrderHt && !/^0+(\.0+)?$/.test(s.minOrderHt)
      ? `${frNum(s.minOrderHt)} € HT`
      : "Sans franco";
const feeText = (s: PackageSupplier) =>
  s.deliveryFeeMode === "fixed" && s.deliveryFeeFixed
    ? `${frNum(s.deliveryFeeFixed)} € HT`
    : s.deliveryFeeMode === "percent" && s.deliveryFeePercent
      ? `${frNum(percentOf(s.deliveryFeePercent))} %`
      : s.deliveryFeeMode === "tiers" && s.deliveryFeeTiers?.length
        ? s.deliveryFeeTiers.map((t) => `dès ${frNum(t.from)} € : ${frNum(t.fee)} €`).join(" ; ")
        : "Aucun";
/** Fraction « 0.0350 » → pourcentage « 3.5 » sans flottant (décalage de la virgule). */
export function percentOf(fraction: string): string {
  const [i = "0", f = ""] = fraction.split(".");
  const digits = (i + (f + "00").slice(0, 2)).replace(/^0+(?=\d)/, "");
  const rest = f.slice(2).replace(/0+$/, "");
  return rest ? `${digits}.${rest}` : digits;
}

/** Tableau lisible des fournisseurs et de leur planning (fournisseurs.xlsx). Le numéro client reste à saisir dans le nouvel établissement. */
export function suppliersSheet(data: SupplierPackageData): { head: string[]; rows: (string | null)[][] } {
  const head = [
    "Fournisseur",
    "Famille",
    "SIRET",
    "Contact",
    "Téléphone",
    "E-mail",
    "E-mails des commandes",
    "Adresse",
    "Code postal",
    "Ville",
    "Jours de livraison",
    "Délai",
    "Heure limite",
    "Franco",
    "Frais de livraison",
    "Cas particulier",
    "Produits",
    "Logo",
    "Numéro client",
  ];
  const count = new Map<string, number>();
  for (const o of data.offers) count.set(o.supplierKey, (count.get(o.supplierKey) ?? 0) + 1);
  const rows = data.suppliers.map((s) => [
    s.name,
    s.family,
    s.siret,
    s.contactName,
    s.phone,
    s.email,
    s.orderEmail,
    s.addressLine,
    s.postalCode,
    s.city,
    daysText(s.deliveryDays),
    s.leadTimeDays === null ? null : s.leadTimeDays === 0 ? "Jour même" : `J+${s.leadTimeDays}`,
    s.orderCutoff,
    francoText(s),
    feeText(s),
    s.orderNote,
    String(count.get(s.key) ?? 0),
    s.logo ? "Oui" : "Non",
    "À saisir dans le nouvel établissement",
  ]);
  return { head, rows };
}

/** Tableau lisible de la mercuriale (mercuriale.xlsx). */
export function mercurialeSheet(data: SupplierPackageData): { head: string[]; rows: (string | null)[][] } {
  const sup = new Map(data.suppliers.map((s) => [s.key, s.name]));
  const item = new Map(data.items.map((i) => [i.key, i]));
  const head = [
    "Fournisseur",
    "Produit",
    "Catégorie",
    "Référence",
    "Prix HT",
    "Pour",
    "Unité",
    "Conditionnement",
    "Date du prix",
  ];
  const rows = data.offers
    .map((o) => {
      const it = item.get(o.itemKey);
      return [
        sup.get(o.supplierKey) ?? null,
        it?.name ?? null,
        it?.family ?? null,
        o.supplierRef,
        /^0+(\.0+)?$/.test(o.priceHt) ? "Donnée manquante" : frNum(o.priceHt),
        frNum(o.contentQuantity),
        o.contentUnit,
        o.packLabel,
        o.priceDate ? o.priceDate.split("-").reverse().join("/") : null,
      ];
    })
    .sort((a, b) => `${a[0]}|${a[1]}`.localeCompare(`${b[0]}|${b[1]}`, "fr"));
  return { head, rows };
}

/** Écrit le paquet .zip. `images` : chemin (logos/…, categories/…) → octets, chaque chemin cité par les données. */
export async function buildSupplierPackage(
  data: SupplierPackageData,
  images: ReadonlyMap<string, Uint8Array>,
): Promise<Uint8Array> {
  const parsed = packageSchema.parse(data);
  const sheet = suppliersSheet(parsed),
    merc = mercurialeSheet(parsed);
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    [PACKAGE_JSON]: strToU8(JSON.stringify(parsed, null, 1)),
    "fournisseurs.xlsx": await xlsxDoc("Fournisseurs", sheet.head, sheet.rows),
    "LISEZ-MOI.txt": strToU8(
      [
        "Mes fournisseurs ALTAIR",
        "",
        "Pour reprendre ces fournisseurs dans un autre établissement :",
        "ALTAIR Achats > Fournisseurs > Importer > « Depuis un autre établissement ALTAIR », puis déposez ce fichier .zip tel quel.",
        "Vous saisissez le numéro client de chaque fournisseur avant d'importer.",
        "",
        "fournisseurs.xlsx et mercuriale.xlsx : les mêmes données, à lire dans Excel (ne pas modifier le fichier .zip).",
      ].join("\r\n"),
    ),
  };
  if (merc.rows.length)
    files["mercuriale.xlsx"] = await xlsxDoc("Mercuriale", merc.head, merc.rows, { moneyColumns: ["Prix HT"] });
  for (const [path, bytes] of images) files[path] = [bytes, { level: 0 }];
  return zipHorsDuFil(files);
}

/** Lit un paquet déposé : format reconnu, données contrôlées, images citées présentes et de type reconnu. */
export function readSupplierPackage(bytes: Uint8Array): SupplierPackage {
  if (bytes.length > PACKAGE_MAX_BYTES) throw new SupplierPackageError("Fichier trop lourd (5 Mo au plus).");
  let files: Record<string, Uint8Array>;
  try {
    let total = 0;
    files = openZip(bytes, {
      filter: (f) => {
        if (f.originalSize > MAX_ENTRY_BYTES) return false;
        total += f.originalSize;
        if (total > 40_000_000) throw new SupplierPackageError("Fichier trop lourd une fois décompressé.");
        return f.name === PACKAGE_JSON || /^(logos|categories)\//.test(f.name);
      },
    });
  } catch (e) {
    if (e instanceof SupplierPackageError) throw e;
    throw new SupplierPackageError("Ce fichier n'est pas un export « Mes fournisseurs ALTAIR » (.zip).");
  }
  const json = files[PACKAGE_JSON];
  if (!json)
    throw new SupplierPackageError(
      "Ce fichier n'est pas un export « Mes fournisseurs ALTAIR » : déposez le .zip tel qu'ALTAIR l'a créé.",
    );
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(json));
  } catch {
    throw new SupplierPackageError("Fichier abîmé : exportez à nouveau depuis l'autre établissement.");
  }
  const r = packageSchema.safeParse(raw);
  if (!r.success)
    throw new SupplierPackageError(
      "Fichier abîmé ou modifié à la main : exportez à nouveau depuis l'autre établissement.",
    );
  const data = r.data;
  const supKeys = new Set(data.suppliers.map((s) => s.key)),
    itemKeys = new Set(data.items.map((i) => i.key));
  if (supKeys.size !== data.suppliers.length || itemKeys.size !== data.items.length)
    throw new SupplierPackageError("Fichier abîmé (doublons).");
  if (data.offers.some((o) => !supKeys.has(o.supplierKey) || !itemKeys.has(o.itemKey)))
    throw new SupplierPackageError("Fichier abîmé (prix sans fournisseur ni produit).");
  const images = new Map<string, Uint8Array>();
  for (const path of [...data.suppliers.map((s) => s.logo), ...data.families.map((f) => f.image)]) {
    if (path && files[path]) images.set(path, files[path]!);
  }
  return { data, images };
}
