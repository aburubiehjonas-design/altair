/**
 * Commander au catalogue (v0.196, V2 §6) : tous les produits commandables d'un établissement, avec, pour chacun, le prix de chaque
 * fournisseur qui le vend (mercuriale importée, offre saisie, sinon dernier prix payé chez le fournisseur habituel) ramené au kg,
 * au litre ou à l'unité, la prochaine livraison possible (jours de livraison, heure limite, délai) et le fournisseur conseillé
 * (le moins cher qui livre à temps, FIN-PURCH-012). Le panier crée un bon par fournisseur ; validé, chaque bon part par e-mail au
 * fournisseur si la personne le demande, puis attend sa réception.
 * Chaque fonction : permission, filtrage organization_id, établissement contrôlé, audit des écritures (par les services de commande).
 */
import { ordreNom } from "@/lib/db/contient";
import { unpricedLinesSql } from "@/lib/purchasing/unpriced-sql";
import { packKey } from "@/lib/purchasing/cart-packs";
import { orderAmountHt } from "@/lib/purchasing/order-amount";
import { francoOf, type Franco } from "@/lib/purchasing/franco";
import { jourParis } from "@/lib/format/date-heure";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, FinancialInputError, comparisonBase, normalizeStockPrice } from "@/lib/finance";
import { dayAdd, deliveryFor, earliestDelivery, isDeliverable, normalizeDays } from "@/lib/purchasing/order-day";
const frDay = (iso: string) =>
  dateFr({
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
import { rankOffers } from "@/lib/purchasing/best-supplier";
import { productImage } from "@/lib/purchasing/product-images";
import { requireEstablishment } from "@/lib/services/core/scope";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { offerPricesForSuppliers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { orderPlan } from "@/lib/services/purchasing/order-planning";
import { orderPack, type OrderPack } from "@/lib/purchasing/pack-count";
import { establishmentOrderHabits } from "@/lib/services/purchasing/order-habits";
import { habitByItem, type Habit } from "@/lib/purchasing/order-habits";
import { OrderError, feeRule } from "@/lib/services/purchasing/orders-commun";
import {
  assertFranco,
  createOrder,
  holdItemsUnchecked,
  saveOrderDraft,
  sendOrRequestApproval,
} from "@/lib/services/purchasing/orders";
import { emailOrderToSupplier, type OrderEmailResult } from "@/lib/services/purchasing/orders-envoi";
import { COST_CENTERS } from "@/lib/purchasing/cost-centers";
import { removeOrderedLines } from "@/lib/services/purchasing/purchase-cart";
import { writeAudit } from "@/lib/services/core/audit";
import { isCalendarDay } from "@/lib/format/date-heure";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { needsTransmission } from "@/lib/purchasing/order-mail-state";
import { dateFr } from "@/lib/format/premier-du-mois";

export type CatalogPriceSource = "mercuriale" | "dernier_prix" | "catalogue";
export interface CatalogOffer {
  supplierId: string;
  /** Prix HT par unité de stock du produit (6 décimales). */
  unitPriceHt: string;
  /** Prix ramené à la base de comparaison (kg, L ou unité), null si l'unité ne s'y prête pas. */
  normalized: string | null;
  source: CatalogPriceSource;
  priceDate: string | null;
  label: string | null;
  /** Conditionnement chez CE fournisseur (contenu en unités de stock), sinon celui de la fiche produit (v0.225). */
  packSize: string | null;
  packLabel: string | null;
}
export interface CatalogItem {
  itemId: string;
  name: string;
  family: string | null;
  category: string;
  unit: string;
  /** Contenance d'une unité (75 cl la bouteille…) : compte le franco en litres ou en bouteilles (v0.429). */
  netQuantity: string | null;
  netUnit: string | null;
  /** Illustration choisie automatiquement d'après le nom (jamais à ajouter à la main). */
  image: string;
  packLabel: string | null;
  packSize: string | null;
  stock: string | null;
  status: string;
  /**
   * Quantité proposée d'après la prévision et le stock cible, toujours en UNITÉS DE STOCK (C03-001) : l'écran la ramène aux colis
   * du fournisseur choisi, qui n'a pas forcément le colis de la fiche.
   */
  suggested: string | null;
  /** D'où vient la quantité proposée (lot 2, A-14) : stock cible réglé, ou habitude des commandes passées. */
  suggestedFrom: "stock" | "habitude" | null;
  /** Commande habituelle (A-15) : fournisseur et quantité (mêmes unités que « suggested ») des 8 dernières semaines. */
  usual: { supplierId: string; quantity: string; due: boolean } | null;
  /** Plats et boissons de la carte (fiches avec prix de vente, sous-recettes comprises) qui utilisent ce produit. */
  dishes: string[];
  baseLabel: string;
  defaultSupplierId: string | null;
  offers: CatalogOffer[];
  cheapest: string | null;
  earliest: string | null;
}
export interface CatalogSupplier {
  id: string;
  name: string;
  email: string | null;
  /** Téléphone de la fiche, pour transmettre soi-même une commande qui n'est pas partie par e-mail (AC-01, v0.587). */
  phone: string | null;
  minOrderHt: string | null;
  cutoff: string | null;
  cutoffPassed: boolean;
  /** Franco en euros, bouteilles ou litres (v0.429) ; null sans franco. */
  franco: Franco | null;
  /** Livraison obtenue en commandant maintenant (heure limite comprise). */
  delivery: string | null;
  deliveryDays: number[];
  leadTimeDays: number | null;
  fee: ReturnType<typeof feeRule>;
}

const hhmmParis = (now: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
/** Le format est gardé : en créer un par commande prenait 27 ms de l’accueil d’un groupe (C10-131). */
const todayParis = (now: Date) => jourParis(now);

/** Livraison possible si l'on commande maintenant : aujourd'hui avant l'heure limite, sinon demain. */
export function deliveryIfOrderedNow(
  today: string,
  time: string,
  s: { deliveryDays: number[]; orderCutoff: string | null; leadTimeDays: number | null },
) {
  const passed = !!s.orderCutoff && time >= s.orderCutoff;
  const delivery = deliveryFor(passed ? dayAdd(today, 1) : today, {
    deliveryDays: normalizeDays(s.deliveryDays),
    cutoff: s.orderCutoff,
    leadTimeDays: s.leadTimeDays,
  });
  return { delivery, cutoffPassed: passed };
}

/** Plats de la carte (fiche avec prix de vente, non archivée) qui utilisent chaque produit, sous-recettes comprises (5 niveaux). */
async function dishesByItem(ctx: AccessContext, dbx: DB): Promise<Map<string, string[]>> {
  const R = schema.recipes,
    RL = schema.recipeLines;
  const [recipes, lines] = await Promise.all([
    dbx
      .select({ id: R.id, name: R.name, price: R.sellingPriceTtc })
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt))),
    dbx
      .select({ recipeId: RL.recipeId, itemId: RL.itemId, sub: RL.subRecipeId })
      .from(RL)
      .where(eq(RL.organizationId, ctx.organizationId)),
  ]);
  const byRecipe = new Map<string, { items: string[]; subs: string[] }>();
  for (const l of lines) {
    const e = byRecipe.get(l.recipeId) ?? { items: [], subs: [] };
    if (l.itemId) e.items.push(l.itemId);
    if (l.sub) e.subs.push(l.sub);
    byRecipe.set(l.recipeId, e);
  }
  const out = new Map<string, string[]>();
  for (const dish of recipes.filter((r) => r.price !== null)) {
    const seen = new Set<string>();
    const walk = (id: string, depth: number) => {
      if (depth > 5 || seen.has(id)) return;
      seen.add(id);
      const e = byRecipe.get(id);
      if (!e) return;
      for (const it of e.items) {
        const l = out.get(it) ?? [];
        if (!l.includes(dish.name)) l.push(dish.name);
        out.set(it, l);
      }
      for (const s of e.subs) walk(s, depth + 1);
    };
    walk(dish.id, 0);
  }
  for (const l of out.values()) l.sort((a, b) => a.localeCompare(b, "fr"));
  return out;
}

const packFields = (p: OrderPack) => ({ packSize: p.size, packLabel: p.label });

/** Quantité proposée : le stock cible réglé passe d'abord, sinon l'habitude quand le produit est à recommander. */
function suggestion(
  fromStock: string | undefined,
  h: Habit | undefined,
  offers: readonly CatalogOffer[],
): Pick<CatalogItem, "suggested" | "suggestedFrom" | "usual"> {
  const usual =
    h && offers.some((o) => o.supplierId === h.supplierId)
      ? { supplierId: h.supplierId, quantity: h.usual, due: h.due }
      : null;
  if (fromStock) return { suggested: fromStock, suggestedFrom: "stock", usual };
  if (usual?.due) return { suggested: new D(usual.quantity).toFixed(4), suggestedFrom: "habitude", usual };
  return { suggested: null, suggestedFrom: null, usual };
}

export async function orderingCatalog(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = todayParis(now),
    time = hhmmParis(now);
  const S = schema.suppliers;
  // Lot 2 (A-14) : sans seuil réglé, la quantité vient des commandes des 8 dernières semaines (produit à recommander).
  // Lancé dès le départ (v0.677) : ne dépend pas du stock, il n'attend plus la première série de lectures.
  const habitsP = establishmentOrderHabits(ctx, establishmentId, now, dbx)
    .then(habitByItem)
    .catch((e: unknown) => {
      console.error("[catalogue] habitudes", e);
      return new Map<string, Habit>();
    });
  const [sups, levels, dishes, offerSuppliers, ownPhotos] = await Promise.all([
    dbx
      .select()
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.archivedAt)))
      .orderBy(asc(ordreNom(S.name))),
    stockLevels(ctx, establishmentId, { asOf: today }, dbx),
    dishesByItem(ctx, dbx),
    dbx
      .selectDistinct({ id: schema.supplierOffers.supplierId })
      .from(schema.supplierOffers)
      .where(
        and(eq(schema.supplierOffers.organizationId, ctx.organizationId), isNull(schema.supplierOffers.archivedAt)),
      ),
    itemDisplayPhotos(ctx, undefined, dbx),
  ]);
  const active = levels.filter((r) => !r.item.archivedAt);
  const itemsRef = active.map((r) => ({ id: r.item.id, unit: r.item.unit, supplierRef: r.item.supplierRef }));
  const supIds = new Set(sups.map((s) => s.id));
  // v0.572 : prix, quantités proposées et habitudes lus ensemble, et le stock déjà lu ci-dessus resservi au plan de commande
  // (avant : lus l'un après l'autre, et tout le stock relu une seconde fois par orderPlan).
  const [offerMaps, suggested, habits] = await Promise.all([
    offerPricesForSuppliers(
      ctx,
      offerSuppliers.map((o) => o.id).filter((id) => supIds.has(id)),
      itemsRef,
      dbx,
    ),
    orderPlan(ctx, establishmentId, now, dbx, { levels })
      .then(
        (plan) =>
          new Map<string, string>(
            plan.suppliers.flatMap((p) =>
              p.lines.filter((l) => l.need.packs).map((l) => [l.itemId, l.need.units!.toFixed(4)] as const),
            ),
          ),
      )
      .catch((e: unknown) => {
        console.error("[catalogue] quantités proposées", e);
        return new Map<string, string>();
      }),
    habitsP,
  ]);

  const suppliers: CatalogSupplier[] = sups.map((s) => {
    const d = deliveryIfOrderedNow(today, time, s);
    return {
      id: s.id,
      name: s.name,
      email: orderMailboxes(s).join(", ") || null,
      phone: s.phone?.trim() || null,
      minOrderHt: s.minOrderHt,
      franco: francoOf(s),
      cutoff: s.orderCutoff,
      cutoffPassed: d.cutoffPassed,
      delivery: d.delivery,
      deliveryDays: normalizeDays(s.deliveryDays),
      leadTimeDays: s.leadTimeDays,
      fee: feeRule(s),
    };
  });
  const supById = new Map(suppliers.map((s) => [s.id, s]));

  const items: CatalogItem[] = [];
  /** Suivis mais sans aucun prix : dits à l'écran, sinon ils manquent sans explication (C03-294). */
  const unpriced: { itemId: string; name: string }[] = [];
  for (const r of active) {
    const base = comparisonBase(r.item.unit);
    const offers: CatalogOffer[] = [];
    const hiddenAt = new Set<string>();
    for (const [sid, m] of offerMaps) {
      const o = m.get(r.item.id);
      // Offre masquée dans la mercuriale (v0.222) : ce fournisseur n'est plus proposé pour ce produit.
      if (o?.hidden) {
        hiddenAt.add(sid);
        continue;
      }
      if (!o?.price) continue;
      offers.push({
        supplierId: sid,
        unitPriceHt: o.price,
        normalized: normalizeStockPrice(o.price, r.item.unit, base)?.toFixed(6) ?? null,
        source: "mercuriale",
        priceDate: o.priceDate,
        label: o.label,
        ...packFields(orderPack(r.item, o)),
      });
    }
    const def = r.item.defaultSupplierId;
    if (def && supById.has(def) && !hiddenAt.has(def) && !offers.some((o) => o.supplierId === def)) {
      const last =
        r.price && r.price.supplierId === def && ["facture", "reception", "pennylane"].includes(r.price.source)
          ? r.price
          : null;
      const price = last?.price ?? r.item.catalogPriceHt;
      if (price && new D(price).gt(0))
        offers.push({
          supplierId: def,
          unitPriceHt: new D(price).toFixed(6),
          normalized: normalizeStockPrice(price, r.item.unit, base)?.toFixed(6) ?? null,
          source: last ? "dernier_prix" : "catalogue",
          priceDate: last?.date ?? r.item.catalogPriceDate ?? null,
          label: null,
          // Même colis que celui de l'enregistrement du bon, même si le prix de l'offre est illisible.
          ...packFields(orderPack(r.item, offerMaps.get(def)?.get(r.item.id))),
        });
    }
    if (!offers.length) {
      // Masqué exprès dans une mercuriale : rien à signaler.
      if (!hiddenAt.size) unpriced.push({ itemId: r.item.id, name: r.item.name });
      continue;
    }
    const rank = rankOffers(
      offers.map((o) => ({
        supplierId: o.supplierId,
        normalized: o.normalized ? new D(o.normalized) : new D(o.unitPriceHt),
        delivery: supById.get(o.supplierId)?.delivery ?? null,
      })),
    );
    offers.sort((a, b) => new D(a.normalized ?? a.unitPriceHt).comparedTo(new D(b.normalized ?? b.unitPriceHt)));
    items.push({
      itemId: r.item.id,
      name: r.item.name,
      family: r.item.family,
      category: r.item.category,
      unit: r.item.unit,
      netQuantity: r.item.netQuantity,
      netUnit: r.item.netUnit,
      image: productImage(r.item.name, r.item.family, r.item.category, ownPhotos.get(r.item.id)),
      packLabel: r.item.packLabel,
      packSize: r.item.packSize,
      stock: r.levelQuantity?.toDecimalPlaces(4).toString() ?? null,
      status: r.status,
      ...suggestion(suggested.get(r.item.id), habits.get(r.item.id), offers),
      dishes: dishes.get(r.item.id) ?? [],
      baseLabel: base.label,
      defaultSupplierId: def,
      offers,
      cheapest: rank.cheapest,
      earliest: rank.earliest,
    });
  }
  items.sort((a, b) => Number(!a.suggested) - Number(!b.suggested) || a.name.localeCompare(b.name, "fr"));
  const families = [...new Set(items.map((i) => i.family).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  return {
    today,
    time,
    items,
    unpriced: unpriced.sort((a, b) => a.name.localeCompare(b.name, "fr")),
    suppliers: suppliers.filter((s) => items.some((i) => i.offers.some((o) => o.supplierId === s.id))),
    families,
  };
}

export const cartSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid("Produit invalide"),
        supplierId: z.string().uuid("Fournisseur invalide"),
        /** Colis si le produit a un conditionnement, sinon unités de stock. */
        amount: z
          .string()
          .trim()
          .transform((v) => v.replace(",", "."))
          .refine((v) => /^\d{1,7}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Quantité illisible (ex. 2,5)."),
        /** Unité et colis affichés au panier (`packKey`) : une page restée ouverte pendant leur changement est refusée. */
        pack: z.string().max(80).optional(),
      }),
    )
    .min(1, "Le panier est vide.")
    .max(300, "300 lignes au maximum"),
  send: z.boolean().default(false),
  /** Poste qui commande (v0.401) : cuisine, bar, salle ou entretien. */
  costCenter: z.enum(COST_CENTERS, { message: "Choisissez le poste : cuisine, bar, salle ou entretien." }).optional(),
  email: z.boolean().default(true),
  /**
   * Identifiant d'envoi du panier, tiré par l'appareil (audit Achats du 21/12/2026, ACH100-05) : un même panier renvoyé (réseau
   * coupé après l'envoi, double appui, page rechargée) ne crée ni n'envoie une seconde commande au fournisseur.
   */
  submissionId: z.string().uuid().optional(),
  /** Par fournisseur (v0.208) : date de livraison choisie au panier et commentaire du bon. */
  suppliers: z
    .record(
      z.string().uuid("Fournisseur invalide"),
      z.object({
        expectedDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de livraison incomplète : choisissez le jour, le mois et l'année.")
          .refine(isCalendarDay, "Date de livraison incomplète : choisissez le jour, le mois et l'année.")
          .optional()
          .nullable(),
        comment: z.string().trim().max(500, "Commentaire : 500 caractères au plus").optional().nullable(),
      }),
    )
    .optional(),
});
export type CartInput = z.input<typeof cartSchema>;

export interface CartResult {
  orderId: string;
  supplierId: string;
  supplierName: string;
  number: string | null;
  expectedDate: string;
  totalHt: string;
  mail: OrderEmailResult | null;
  /** Téléphone du fournisseur (bouton « Appeler » quand l'e-mail n'est pas parti). */
  supplierPhone?: string | null;
  /** Envoi refusé pour ce bon (AC-03) : il reste en brouillon, les autres bons du panier sont partis. */
  error?: string;
  /** Dépasse le budget de la semaine du poste : en attente de validation, pas encore partie chez le fournisseur (v0.401). */
  pendingApproval?: string;
  /** Panier déjà reçu avec ce même identifiant d'envoi : rien n'a été recréé ni renvoyé (ACH100-05). */
  alreadySubmitted?: boolean;
  /** Même contenu déjà commandé depuis moins de 5 minutes par un autre envoi : dit à la personne. */
  sameCart?: boolean;
}

/** Panier déjà reçu (ACH100-05) : commandes créées par le premier envoi. */
class CartAlreadySubmitted extends Error {
  constructor(
    readonly orderIds: string[],
    readonly twin = false,
  ) {
    super("Panier déjà envoyé");
  }
}

/** Envoi de panier déjà enregistré avec cet identifiant (journal d'audit du même établissement, 7 derniers jours). */
async function previousCartOrders(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  submissionId: string,
): Promise<string[] | null> {
  const A = schema.auditLog;
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "establishment"),
        eq(A.entityId, establishmentId),
        eq(A.action, "purchase_order.cart"),
        sql`${A.createdAt} > now() - interval '7 days'`,
        sql`${A.after}->>'submissionId' = ${submissionId}`,
      ),
    )
    .limit(1);
  if (!row) return null;
  const ids = (row.after as { orderIds?: unknown } | null)?.orderIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
}

/** Même panier reçu d'un second appareil (panier partagé) dans ce délai : un doublon, pas une nouvelle commande. */
const SAME_CART_MINUTES = 5;

/**
 * Empreinte d'un panier : poste, produits, fournisseurs, quantités, dates de livraison et envoi (ou brouillon). Sans le poste,
 * « 2 cartons d'eau » du bar étaient pris pour ceux que la cuisine venait de commander, et ne partaient pas (C03-236).
 */
function cartFingerprint(data: z.output<typeof cartSchema>): string {
  const lines = data.lines.map((l) => `${l.itemId}:${l.supplierId}:${new D(l.amount).toString()}`).sort();
  const dates = Object.entries(data.suppliers ?? {})
    .map(([id, o]) => `${id}:${o?.expectedDate ?? ""}`)
    .sort();
  return createHash("sha256")
    .update(JSON.stringify([data.send, data.costCenter ?? null, lines, dates]))
    .digest("hex");
}

/**
 * Tablette et téléphone ouverts sur le même panier partagé : validé sur les deux à quelques secondes d'écart, il partait
 * deux fois chez le fournisseur (identifiants d'envoi différents). Une commande annulée ou supprimée depuis ne compte pas.
 */
async function sameCartOrders(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  fingerprint: string,
): Promise<string[] | null> {
  const A = schema.auditLog,
    O = schema.purchaseOrders;
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "establishment"),
        eq(A.entityId, establishmentId),
        eq(A.action, "purchase_order.cart"),
        sql`${A.createdAt} > now() - make_interval(mins => ${SAME_CART_MINUTES})`,
        sql`${A.after}->>'fingerprint' = ${fingerprint}`,
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const ids = (row?.after as { orderIds?: unknown } | null)?.orderIds;
  if (!Array.isArray(ids) || !ids.length) return null;
  const alive = await dbx
    .select({ id: O.id })
    .from(O)
    .where(and(eq(O.organizationId, organizationId), inArray(O.id, ids as string[]), ne(O.status, "cancelled")));
  return alive.length === ids.length ? (ids as string[]) : null;
}

/** Résultat d'un panier déjà reçu, relu depuis ses commandes (aucun envoi, aucun e-mail). */
async function alreadySubmittedResults(ctx: AccessContext, orderIds: string[], dbx: DB): Promise<CartResult[]> {
  if (!orderIds.length) return [];
  const O = schema.purchaseOrders;
  const rows = await dbx
    .select({
      id: O.id,
      supplierId: O.supplierId,
      number: O.number,
      expectedDate: O.expectedDate,
      totalHt: O.totalHt,
      emailedTo: O.emailedTo,
      approvalRequestedAt: O.approvalRequestedAt,
      supplierName: schema.suppliers.name,
      supplierPhone: schema.suppliers.phone,
    })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .where(and(eq(O.organizationId, ctx.organizationId), inArray(O.id, orderIds)));
  // Même ordre qu'au premier envoi : l'écran nomme les fournisseurs dans cet ordre.
  rows.sort((a, b) => orderIds.indexOf(a.id) - orderIds.indexOf(b.id));
  return rows.map((r) => ({
    orderId: r.id,
    supplierId: r.supplierId,
    supplierName: r.supplierName,
    number: r.number,
    expectedDate: r.expectedDate,
    totalHt: r.totalHt,
    mail: r.number
      ? r.emailedTo
        ? { emailed: true as const, to: r.emailedTo }
        : { emailed: false as const, reason: "erreur" as const }
      : null,
    supplierPhone: r.supplierPhone,
    alreadySubmitted: true,
    ...(r.approvalRequestedAt && !r.number ? { pendingApproval: "En attente de validation (budget dépassé)." } : {}),
  }));
}

/**
 * Panier → un bon par fournisseur, au prix du catalogue (recalculé ici, jamais celui envoyé par le navigateur), livraison à la
 * prochaine date possible, ou à la date choisie au panier (v0.208). `send` : chaque bon est validé (numéroté) puis, si `email`, envoyé par e-mail au fournisseur.
 */
export async function submitCart(
  ctx: AccessContext,
  input: CartInput,
  orgName: string,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<CartResult[]> {
  assertPermission(ctx, "purchases.manage");
  const data = cartSchema.parse(input);
  if (data.submissionId) {
    await requireEstablishment(ctx, data.establishmentId, dbx);
    const prev = await previousCartOrders(dbx, ctx.organizationId, data.establishmentId, data.submissionId);
    if (prev) return alreadySubmittedResults(ctx, prev, dbx);
  }
  const key = (l: { itemId: string; supplierId: string }) => `${l.itemId}:${l.supplierId}`;
  if (new Set(data.lines.map(key)).size !== data.lines.length)
    throw new OrderError("Un produit apparaît deux fois chez le même fournisseur.");
  const cat = await orderingCatalog(ctx, data.establishmentId, now, dbx);
  const items = new Map(cat.items.map((i) => [i.itemId, i]));
  const sups = new Map(cat.suppliers.map((s) => [s.id, s]));
  const groups = new Map<
    string,
    { itemId: string; amount: string; unitPriceHt: string; packSize: string | null; packLabel: string | null }[]
  >();
  for (const l of data.lines) {
    const it = items.get(l.itemId);
    const off = it?.offers.find((o) => o.supplierId === l.supplierId);
    if (!it || !off)
      throw new OrderError(
        `${it?.name ?? "Un produit"} n'a pas de prix connu chez ce fournisseur : choisissez-en un autre.`,
      );
    // « 3 bouteilles » validées après l'ajout d'un colis de 6 sur la fiche partaient en 3 cartons (appli Commande, tour 57).
    if (l.pack && l.pack !== packKey(it.unit, off.packSize))
      throw new OrderError(
        `Le colis de « ${it.name} » a changé pendant votre commande : rechargez la page, puis vérifiez sa quantité.`,
      );
    const g = groups.get(l.supplierId) ?? [];
    g.push({
      itemId: l.itemId,
      amount: l.amount,
      unitPriceHt: off.unitPriceHt,
      packSize: off.packSize,
      packLabel: off.packLabel,
    });
    groups.set(l.supplierId, g);
  }
  const today = todayParis(now);
  const fingerprint = cartFingerprint(data);
  let created: { id: string; supplierId: string; expectedDate: string }[];
  try {
    created = await createCartOrders();
  } catch (e) {
    if (e instanceof CartAlreadySubmitted) {
      const done = await alreadySubmittedResults(ctx, e.orderIds, dbx);
      return e.twin ? done.map((x) => ({ ...x, sameCart: true })) : done;
    }
    throw e;
  }
  async function createCartOrders() {
    return dbx.transaction(async (tx) => {
      const t = tx;
      // Deux envois simultanés du même panier : le second attend le premier, puis le trouve dans le journal (ACH100-05).
      if (data.submissionId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`altair:cart:${data.submissionId}`}))`);
        const prev = await previousCartOrders(t, ctx.organizationId, data.establishmentId, data.submissionId);
        if (prev) throw new CartAlreadySubmitted(prev);
        // Puis le même panier validé sur un autre appareil : un seul à la fois par établissement et par contenu.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`altair:cart:${data.establishmentId}:${fingerprint}`}))`,
        );
        const twin = await sameCartOrders(t, ctx.organizationId, data.establishmentId, fingerprint);
        if (twin) throw new CartAlreadySubmitted(twin, true);
      }
      const out: { id: string; supplierId: string; expectedDate: string }[] = [];
      // Tenus avant la première ligne de journal ; passés en litres depuis la lecture du catalogue, prix et quantité seraient faux.
      const held = await holdItemsUnchecked(tx, ctx.organizationId, [...new Set(data.lines.map((l) => l.itemId))]);
      const converted = held.find((i) => i.unit !== items.get(i.id)!.unit);
      if (converted)
        throw new OrderError(
          `« ${converted.name} » a changé d'unité pendant votre commande : rechargez la page, puis vérifiez sa quantité.`,
        );
      for (const [sid, lines] of groups) {
        const s = sups.get(sid);
        if (!s) throw new OrderError("Fournisseur introuvable ou archivé.", { code: "introuvable" });
        const opt = data.suppliers?.[sid];
        if (opt?.expectedDate && opt.expectedDate < today)
          throw new OrderError(`${s.name} : la date de livraison est passée.`);
        // v0.260 : jamais une date que le fournisseur ne peut pas tenir (jours de livraison, délai, heure limite).
        const rhythm = { deliveryDays: s.deliveryDays, cutoff: s.cutoff, leadTimeDays: s.leadTimeDays };
        if (opt?.expectedDate && !isDeliverable(opt.expectedDate, today, hhmmParis(now), rhythm)) {
          const first = earliestDelivery(today, hhmmParis(now), rhythm);
          throw new OrderError(
            `${s.name} ne peut pas livrer le ${frDay(opt.expectedDate)}${first ? ` : première livraison possible le ${frDay(first)}` : ""}.`,
          );
        }
        const expectedDate = opt?.expectedDate || s.delivery || dayAdd(today, Math.max(1, s.leadTimeDays ?? 1));
        const o = await createOrder(
          ctx,
          { establishmentId: data.establishmentId, supplierId: sid, expectedDate, costCenter: data.costCenter ?? null },
          t,
        );
        await saveOrderDraft(ctx, o.id, { expectedDate, comment: opt?.comment || null, lines }, t);
        // Franco : tout ou rien, aucune commande n'est créée si l'une de celles à envoyer est sous le minimum.
        if (data.send) {
          const [d] = await tx
            .select({ ht: schema.purchaseOrders.linesHt })
            .from(schema.purchaseOrders)
            .where(eq(schema.purchaseOrders.id, o.id));
          await assertFranco(t, sid, d!.ht, o.id);
        }
        out.push({ id: o.id, supplierId: sid, expectedDate });
      }
      await removeOrderedLines(tx, ctx, data.establishmentId, data.lines);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "purchase_order.cart",
        entityType: "establishment",
        entityId: data.establishmentId,
        after: {
          orders: out.length,
          lines: data.lines.length,
          send: data.send,
          ...(data.submissionId
            ? { submissionId: data.submissionId, fingerprint, orderIds: out.map((o) => o.id) }
            : {}),
        },
      });
      return out;
    });
  }
  const results: CartResult[] = [];
  for (const c of created) {
    let number: string | null = null,
      mail: OrderEmailResult | null = null,
      pendingApproval: string | undefined;
    let error: string | undefined;
    if (data.send) {
      // Budget du poste (v0.401) : les bons sont envoyés un par un, chacun compte dans l'engagé du suivant.
      // Un bon refusé (AC-03, audit Achats 18/12/2026) reste en brouillon sans arrêter les suivants : la personne voit ce qui
      // est parti et ne renvoie pas le panier entier (le premier fournisseur recevrait la commande deux fois).
      try {
        const r = await sendOrRequestApproval(ctx, c.id, dbx);
        if (r.sent) number = r.number;
        else pendingApproval = r.reason;
      } catch (e) {
        if (!(e instanceof OrderError) && !(e instanceof FinancialInputError)) console.error("[panier] envoi", e);
        error =
          e instanceof OrderError || e instanceof FinancialInputError
            ? e.message
            : "Erreur technique : ce bon est resté en brouillon. Réessayez dans un instant.";
      }
      // E-mail du bon : une panne de préparation n'est pas une « adresse invalide » (AC-02) ; la commande est à transmettre.
      if (number && data.email)
        mail = await emailOrderToSupplier(ctx, c.id, orgName, dbx).catch((e) => {
          console.error("[panier] e-mail", e);
          return { emailed: false as const, reason: "erreur" as const };
        });
    }
    const [o] = await dbx
      .select({ totalHt: schema.purchaseOrders.totalHt })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.id, c.id));
    results.push({
      orderId: c.id,
      supplierId: c.supplierId,
      supplierName: sups.get(c.supplierId)!.name,
      number,
      expectedDate: c.expectedDate,
      totalHt: o?.totalHt ?? "0",
      mail,
      supplierPhone: sups.get(c.supplierId)!.phone,
      ...(pendingApproval ? { pendingApproval } : {}),
      ...(error ? { error } : {}),
    });
  }
  return results;
}

/** Bons attendus et reçus récemment, par date de livraison (onglet Réceptions). */
export async function receptionsByDate(
  ctx: AccessContext,
  establishmentIds: string[],
  now = new Date(),
  dbx: DB = defaultDb,
  /** `aRecevoir` : sans les livraisons déjà reçues, que l'accueil ne montre pas (C10-130). */
  opts: { aRecevoir?: boolean } = {},
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length)
    return { today: todayParis(now), days: [] as { day: string; orders: ReceptionRow[] }[], stale: 0 };
  const today = todayParis(now);
  const O = schema.purchaseOrders;
  // Une commande jamais réceptionnée depuis plus de STALE_DAYS jours ne s'affiche plus ici (elle reste dans Commandes,
  // onglet « À recevoir ») : sinon la page grossit sans fin avec l'historique. Elle est comptée pour le signaler.
  const staleBefore = dayAdd(today, -STALE_DAYS);
  const [staleRow] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(O)
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, establishmentIds),
        inArray(O.status, ["sent", "confirmed"]),
        sql`${O.expectedDate} < ${staleBefore}`,
      ),
    );
  const rows = await dbx
    .select({
      o: O,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      lines: sql<number>`(select count(*)::int from ${schema.purchaseOrderLines} l where l.order_id = ${O.id})`,
      unpriced: unpricedLinesSql(),
    })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, establishmentIds),
        or(
          and(inArray(O.status, ["sent", "confirmed"]), gte(O.expectedDate, staleBefore)),
          opts.aRecevoir ? undefined : and(eq(O.status, "received"), gte(O.receivedDate, dayAdd(today, -14))),
        ),
      ),
    )
    .orderBy(asc(O.expectedDate), asc(schema.suppliers.name));
  // Une commande « À transmettre » (aucun e-mail parti) ne doit pas paraître simplement « Prévue » : le fournisseur ne
  // l'a peut-être pas (audit Achats 23/12).
  const mail = await orderMailStates(
    ctx,
    rows.filter((r) => r.o.status !== "received").map((r) => r.o),
    dbx,
  );
  const days = new Map<string, ReceptionRow[]>();
  for (const r of rows) {
    const d = r.o.status === "received" ? String(r.o.receivedDate) : String(r.o.expectedDate);
    const state: ReceptionState =
      r.o.status === "received" ? "recue" : d < today ? "en_retard" : d === today ? "aujourdhui" : "a_venir";
    const list = days.get(d) ?? [];
    list.push({
      id: r.o.id,
      number: r.o.number,
      supplierId: r.o.supplierId,
      supplierName: r.supplierName,
      establishmentName: r.establishmentName,
      lines: r.lines,
      totalHt: orderAmountHt(r.o).toFixed(),
      unpriced: r.unpriced,
      state,
      confirmed: r.o.status === "confirmed",
      emailed: !!r.o.emailedTo,
      toTransmit: needsTransmission(mail.get(r.o.id)),
      expectedDate: String(r.o.expectedDate),
      orderedOn: r.o.orderedAt ? todayParis(r.o.orderedAt) : null,
    });
    days.set(d, list);
  }
  const order = (d: string) => (d < today ? 1 : 0);
  return {
    today,
    stale: staleRow?.n ?? 0,
    days: [...days]
      .map(([day, orders]) => ({ day, orders }))
      .sort((a, b) => {
        // Attendues d'abord (en retard, aujourd'hui, à venir), puis les reçues de la plus récente à la plus ancienne.
        const ra = a.orders.every((o) => o.state === "recue"),
          rb = b.orders.every((o) => o.state === "recue");
        if (ra !== rb) return ra ? 1 : -1;
        return ra ? b.day.localeCompare(a.day) : order(b.day) - order(a.day) || a.day.localeCompare(b.day);
      }),
  };
}
/** Au-delà de ce retard (jours), une commande non réceptionnée quitte la page Réceptions (voir receptionsByDate). */
export const STALE_DAYS = 60;
export type ReceptionState = "en_retard" | "aujourdhui" | "a_venir" | "recue";
export interface ReceptionRow {
  id: string;
  number: string | null;
  supplierId: string;
  supplierName: string;
  establishmentName: string;
  lines: number;
  totalHt: string;
  /** Produits dont le prix reste inconnu : hors du montant. */
  unpriced: number;
  state: ReceptionState;
  confirmed: boolean;
  emailed: boolean;
  /** Aucun e-mail parti chez le fournisseur et commande non confirmée : à lui transmettre soi-même. */
  toTransmit: boolean;
  expectedDate: string;
  orderedOn: string | null;
}
