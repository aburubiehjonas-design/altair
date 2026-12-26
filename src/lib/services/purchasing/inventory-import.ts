/**
 * Import d'un inventaire (V2 §10) : inventaire initial ou comptage fait ailleurs, depuis Excel, CSV ou PDF.
 * 1. Aperçu : chaque ligne du fichier est rapprochée d'un produit (référence, code-barres, puis libellé), la quantité est
 *    convertie dans l'unité de stock (g → kg, cl → L, colis × contenance) ; rien n'est écrit.
 * 2. Application : la personne corrige les rapprochements, choisit de créer les produits absents, puis ALTAIR crée un
 *    inventaire en BROUILLON. Il se relit et se valide comme un comptage normal ; validé, il est figé (triggers).
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { labelMatcher, labelSimilarity, normalizeLabel, MATCH_THRESHOLD } from "@/lib/finance/document-match";
import type { InventoryFileRow } from "@/lib/imports/inventory-file";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { importedStock, newProductFromCount } from "@/lib/purchasing/imported-stock";
import { createInventory, saveInventoryCounts } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { PURCHASE_UNITS as PURCHASE_UNITS_FOR_IMPORT } from "@/lib/services/purchasing/purchases-commun";
import { DomainError } from "@/lib/errors";
import { souffleur } from "@/lib/web/souffleur";
import { isCalendarDay } from "@/lib/format/date-heure";
import { valeurDe } from "@/lib/format/dictionnaire";

export class InventoryImportError extends DomainError {}

export type ImportStatus =
  | "ok"
  | "converti"
  | "a_creer"
  | "non_reconnu"
  | "non_compte"
  | "quantite_illisible"
  | "unite_incompatible"
  | "doublon";

export interface ImportPreviewRow {
  line: number;
  label: string;
  rawQuantity: string;
  rawUnit: string | null;
  itemId: string | null;
  itemName: string | null;
  itemUnit: string | null;
  matchedBy: "reference" | "code_barres" | "libelle" | "ressemblance" | null;
  score: number | null;
  /** Quantité lue dans le fichier, dans son unité (`rawUnit`) ; null si illisible. */
  readQuantity: string | null;
  /** Quantité en unité de stock du produit, null si non calculable. */
  quantity: string | null;
  status: ImportStatus;
  note: string | null;
  /** Produit à créer : unité de stock reconnue, catégorie (food/beverage) et prix lus. */
  create: { unit: string; category: "food" | "beverage" | "cleaning_maintenance"; priceHt: string | null } | null;
}

const BEVERAGE =
  /\b(boisson|boissons|biere|bieres|vin|vins|alcool|alcools|spiritueux|soft|softs|cafe|the|sirop|jus|eau|eaux|cave|bar|liquide)\b/;
const DRINK_NAME =
  /\b(biere|vin|soda|sirop|jus de|eau minerale|eau gazeuse|eau plate|limonade|tonic|cola|whisky|vodka|rhum|gin|tequila|cognac|armagnac|liqueur|vermouth|prosecco|champagne)\b/;
/** Produits de cuisine dont le nom contient celui d'une boisson : vinaigre de vin, jus de veau. */
const KITCHEN_NAME =
  /\b(vinaigre|vinaigrette|sauce|moutarde|jus de (veau|viande|volaille|boeuf|agneau|canard|roti|truffe))\b/;
const NON_FOOD =
  /\b(hygiene|entretien|nettoyage|menage|menager|menagers|droguerie|consommable|consommables|emballage|emballages|non alimentaire)\b/;
const NON_FOOD_NAME =
  /\b(liquide vaisselle|produit vaisselle|lessive|javel|degraissant|desinfectant|detergent|eponge|eponges|sac poubelle|sacs poubelle|essuie tout|papier toilette|film etirable|papier aluminium|gant|gants|savon|serpilliere)\b/;
/** Catégorie proposée pour un produit créé : boisson, non alimentaire (entretien, ménager, emballage) ou alimentaire, d'après la colonne catégorie ou le libellé. */
export function guessCategory(category: string | null, name: string): "food" | "beverage" | "cleaning_maintenance" {
  if (NON_FOOD.test(normalizeLabel(category ?? "")) || (!category && NON_FOOD_NAME.test(normalizeLabel(name))))
    return "cleaning_maintenance";
  return BEVERAGE.test(normalizeLabel(category ?? "")) ||
    (!category && DRINK_NAME.test(normalizeLabel(name)) && !KITCHEN_NAME.test(normalizeLabel(name)))
    ? "beverage"
    : "food";
}

/** Unité de stock reconnue d'une cellule (kg, g, L, cl, pièce, bouteille…), sinon null. */
export function stockUnitOf(raw: string | null): string | null {
  if (!raw) return null;
  const u = normalizeLabel(raw).replace(/ /g, "");
  const map: Record<string, string> = {
    kg: "kg",
    kgs: "kg",
    kilo: "kg",
    kilos: "kg",
    g: "g",
    gr: "g",
    gramme: "g",
    grammes: "g",
    l: "L",
    lt: "L",
    litre: "L",
    litres: "L",
    cl: "cl",
    piece: "pièce",
    pieces: "pièce",
    pce: "pièce",
    pces: "pièce",
    pc: "pièce",
    u: "pièce",
    unite: "pièce",
    unites: "pièce",
    botte: "botte",
    bottes: "botte",
    bouteille: "bouteille",
    bouteilles: "bouteille",
    btl: "bouteille",
    fut: "fût",
    futs: "fût",
    colis: "colis",
    carton: "carton",
    cartons: "carton",
    lot: "lot",
    lots: "lot",
    caisse: "caisse",
    caisses: "caisse",
    pack: "pack",
    packs: "pack",
    bib: "BIB",
    bibs: "BIB",
    sachet: "sachet",
    sachets: "sachet",
  };
  const v = valeurDe(map, u) ?? null;
  return v && (PURCHASE_UNITS_FOR_IMPORT as readonly string[]).includes(v) ? v : null;
}

type Item = {
  id: string;
  name: string;
  unit: string;
  packSize: string | null;
  netQuantity?: string | null;
  netUnit?: string | null;
  supplierRef: string | null;
  barcode: string | null;
};

/** Rapprochement pur (testé sans base) : références, codes-barres, libellé exact, puis ressemblance ≥ seuil. */
export function matchInventoryRows(rows: readonly InventoryFileRow[], items: readonly Item[]): ImportPreviewRow[] {
  return rows.map(rowMatcher(items));
}

/**
 * Case vide, tiret ou « Donnée manquante » (l'export du stock d'ALTAIR) : le produit n'a pas été compté (C03-303). Ces lignes
 * s'affichaient en rouge « Quantité illisible » et cachaient les vraies erreurs de saisie.
 */
const notCounted = (raw: string) =>
  /^(donnee manquante|non compte)?$/.test(normalizeLabel(raw)) && !/[^\s\-–—.a-zà-ÿ]/i.test(raw);

/** Produits préparés une fois, puis une ligne à la fois et dans l'ordre du fichier (les doublons en dépendent). */
function rowMatcher(items: readonly Item[]): (r: InventoryFileRow) => ImportPreviewRow {
  const byRef = new Map<string, Item[]>(),
    byCode = new Map<string, Item>(),
    byName = new Map<string, Item[]>();
  const add = (m: Map<string, Item[]>, k: string, it: Item) => {
    const l = m.get(k);
    if (l) l.push(it);
    else m.set(k, [it]);
  };
  for (const it of items) {
    if (it.supplierRef) add(byRef, normalizeLabel(it.supplierRef), it);
    if (it.barcode) byCode.set(it.barcode.replace(/\D/g, ""), it);
    add(byName, normalizeLabel(it.name), it);
  }
  /** Même nom en kg et à la pièce : celui que l'unité du fichier permet de compter. */
  const countable = (list: Item[], r: InventoryFileRow) =>
    list.find((x) => x.unit === stockUnitOf(r.unit)) ??
    list.find((x) => r.quantity !== null && importedStock(x, r.quantity, r.unit).quantity !== null) ??
    list[0]!;
  const seen = new Set<string>();
  // 3 000 lignes × 1 000 produits comparés un à un bloquaient le serveur une douzaine de secondes, pour tout le monde.
  const closest = labelMatcher(items);
  return (r) => {
    const label = r.name ?? r.ref ?? "";
    let it: Item | null = null,
      matchedBy: ImportPreviewRow["matchedBy"] = null,
      score: number | null = null,
      doubt: string | null = null;
    const ref = r.ref ? normalizeLabel(r.ref) : "";
    if (ref && byCode.has(ref.replace(/\D/g, "")) && /^\d{8,14}$/.test(ref.replace(/\D/g, ""))) {
      it = byCode.get(ref.replace(/\D/g, ""))!;
      matchedBy = "code_barres";
    } else if (r.name && byName.has(normalizeLabel(r.name))) {
      // Avant la référence : deux fournisseurs, ou le logiciel d'avant, peuvent donner le même code à deux produits (C03-212).
      it = countable(byName.get(normalizeLabel(r.name))!, r);
      matchedBy = "libelle";
    } else if (ref && byRef.has(ref)) {
      const near = byRef
        .get(ref)!
        .map((x) => ({ x, s: r.name ? labelSimilarity(r.name, x.name) : 1 }))
        .sort((a, b) => b.s - a.s);
      // Référence partagée et rien pour départager : la personne choisit.
      if (near.length === 1 || near[0]!.s > near[1]!.s) {
        it = near[0]!.x;
        matchedBy = "reference";
        if (near[0]!.s < MATCH_THRESHOLD) doubt = "Même référence, mais un autre nom : vérifiez le produit.";
      }
    } else if (r.name) {
      const best = closest(r.name);
      if (best && best.score >= MATCH_THRESHOLD) {
        it = best.item;
        matchedBy = "ressemblance";
        score = Math.round(best.score * 100) / 100;
      }
    }
    const base = {
      line: r.line,
      label,
      rawQuantity: r.rawQuantity,
      rawUnit: r.unit,
      matchedBy,
      score,
      readQuantity: r.quantity,
      note: null as string | null,
      create: null as ImportPreviewRow["create"],
    };
    if (r.quantity === null)
      return {
        ...base,
        itemId: it?.id ?? null,
        itemName: it?.name ?? null,
        itemUnit: it?.unit ?? null,
        quantity: null,
        status: notCounted(r.rawQuantity) ? ("non_compte" as const) : ("quantite_illisible" as const),
      };
    if (!it) {
      const unit = stockUnitOf(r.unit);
      const made = unit && r.name && r.name.length >= 2 ? newProductFromCount(r.quantity, unit, r.price) : null;
      const create = made && {
        unit: made.unit,
        category: guessCategory(r.category, r.name!),
        priceHt: made.price,
      };
      return {
        ...base,
        itemId: null,
        itemName: null,
        itemUnit: null,
        quantity: made?.quantity ?? r.quantity,
        status: create ? ("a_creer" as const) : ("non_reconnu" as const),
        create,
        note: made
          ? made.note
          : "Choisissez le produit, ou indiquez une unité (kg, L, pièce…) dans le fichier pour le créer.",
      };
    }
    const conv = importedStock(it, r.quantity, r.unit);
    if (conv.quantity === null)
      return {
        ...base,
        itemId: it.id,
        itemName: it.name,
        itemUnit: it.unit,
        quantity: null,
        status: "unite_incompatible" as const,
        note: conv.why,
      };
    const dup = seen.has(it.id);
    seen.add(it.id);
    const converted = !new D(conv.quantity).eq(r.quantity);
    return {
      ...base,
      itemId: it.id,
      itemName: it.name,
      itemUnit: it.unit,
      quantity: conv.quantity,
      status: dup ? ("doublon" as const) : converted ? ("converti" as const) : ("ok" as const),
      note: dup
        ? "Additionné à la ligne précédente du même produit."
        : (doubt ??
          (converted ? `${r.rawQuantity} ${r.unit ?? ""} → ${conv.quantity.replace(".", ",")} ${it.unit}` : null)),
    };
  };
}

async function activeItems(ctx: AccessContext, dbx: DB): Promise<Item[]> {
  const I = schema.purchaseItems;
  return dbx
    .select({
      id: I.id,
      name: I.name,
      unit: I.unit,
      packSize: I.packSize,
      netQuantity: I.netQuantity,
      netUnit: I.netUnit,
      supplierRef: I.supplierRef,
      barcode: I.barcode,
    })
    .from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt)));
}

export async function previewInventoryImport(
  ctx: AccessContext,
  rows: readonly InventoryFileRow[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  if (!rows.length) throw new InventoryImportError("Aucune ligne à importer.");
  // 3 000 lignes × 4 000 produits : 1,7 s de calcul, sans arrêter les autres personnes (C12-120).
  const match = rowMatcher(await activeItems(ctx, dbx)),
    souffle = souffleur();
  const out: ImportPreviewRow[] = [];
  for (const r of rows) {
    out.push(match(r));
    await souffle();
  }
  return out;
}

const qty = z
  .string()
  .trim()
  .transform((v) => v.replace(",", "."))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v), "Quantité illisible (ex. 2,5).");
export const applyImportSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  countDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  fileName: z.string().trim().max(200).default(""),
  lines: z
    .array(
      z.union([
        z.object({ itemId: z.string().uuid(), quantity: qty }),
        z.object({
          create: z.object({
            name: z.string().trim().min(2).max(120),
            unit: z.string(),
            category: z.enum(["food", "beverage", "cleaning_maintenance"]),
            priceHt: z.string().nullable().optional(),
          }),
          quantity: qty,
        }),
      ]),
    )
    .min(1, "Aucune ligne retenue.")
    .max(3000),
});
export type ApplyImportInput = z.input<typeof applyImportSchema>;

/**
 * Crée les produits absents choisis, puis un inventaire en brouillon avec les quantités (même produit sur plusieurs lignes :
 * additionnées). L'inventaire n'est PAS validé : la personne le relit, puis le valide (figé ensuite).
 */
export async function applyInventoryImport(ctx: AccessContext, input: ApplyImportInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = applyImportSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  if (data.countDate > today) throw new InventoryImportError("La date de l'inventaire ne peut pas être dans le futur.");
  const known = new Map((await activeItems(ctx, dbx)).map((i) => [normalizeLabel(i.name) + "|" + i.unit, i.id]));
  const I = schema.purchaseItems;
  const archived = new Set(
    (
      await dbx
        .select({ name: I.name, unit: I.unit })
        .from(I)
        .where(and(eq(I.organizationId, ctx.organizationId), isNotNull(I.archivedAt)))
    ).map((i) => normalizeLabel(i.name) + "|" + i.unit),
  );
  return dbx.transaction(async (tx) => {
    const t = tx;
    let created = 0;
    const totals = new Map<string, D>();
    for (const l of data.lines) {
      let itemId: string;
      if ("itemId" in l) itemId = l.itemId;
      else {
        const key = normalizeLabel(l.create.name) + "|" + l.create.unit;
        const found = known.get(key);
        if (found) itemId = found;
        else {
          const unit = stockUnitOf(l.create.unit);
          if (!unit) throw new InventoryImportError(`« ${l.create.name} » : unité « ${l.create.unit} » inconnue.`);
          if (archived.has(normalizeLabel(l.create.name) + "|" + unit))
            throw new InventoryImportError(
              `« ${l.create.name} » (${unit}) existe déjà dans vos produits archivés : restaurez-le, ou décochez cette ligne.`,
            );
          itemId = (
            await createProduct(
              ctx,
              {
                name: l.create.name,
                unit: unit as (typeof PURCHASE_UNITS_FOR_IMPORT)[number],
                category: l.create.category,
                catalogPriceHt: l.create.priceHt ?? null,
              },
              t,
            )
          ).id;
          // Prix lu dans le fichier : valable à la date du comptage (sinon la valorisation de l'inventaire l'ignorerait).
          if (l.create.priceHt)
            await tx
              .update(schema.purchaseItems)
              .set({ catalogPriceDate: data.countDate })
              .where(eq(schema.purchaseItems.id, itemId));
          known.set(key, itemId);
          created++;
        }
      }
      totals.set(itemId, (totals.get(itemId) ?? new D(0)).plus(l.quantity));
    }
    const inv = await createInventory(
      ctx,
      {
        establishmentId: data.establishmentId,
        countDate: data.countDate,
        label: `Import ${data.fileName}`.slice(0, 80).trim(),
      },
      t,
    );
    const n = await saveInventoryCounts(
      ctx,
      inv.id,
      [...totals].map(([itemId, q]) => ({ itemId, quantity: q.toDecimalPlaces(4).toString() })),
      t,
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "inventory.import",
      entityType: "inventory",
      entityId: inv.id,
      after: { fileName: data.fileName, lines: n, productsCreated: created },
    });
    return { id: inv.id, lines: n, created };
  });
}
